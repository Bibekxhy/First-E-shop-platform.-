// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { sanitizeCategoryTree, itemCategoryId } from '../../data/categories.ts';
import { sanitizePageDecor } from '../../data/pageDecorThemes.ts';
import { normalizeCustomGridPackId } from '../../data/customGridPacks.ts';
import { renameInSubject } from '../../ops/mailIdentity.ts';
import { diffDeleted } from '../../ops/trash.ts';
import { registerPayments } from '../../payments/routes.ts';
import { sendCustomerDirectPush, formatMilestoneMessage, sendOrderTransitionPush } from '../../push/serverPush.ts';
import { messagesFor, rateText } from '../customerMessages.ts';
import { pruneExpiredDirectChats, findCustomerThreads, filterThreadsByChannel } from '../directChat.ts';
import { isHiddenFromStaff } from '../orderExpiry.ts';
import { PriceLookup, repriceOrderLower, serviceMoveAllowed, staffMoveAllowed, staffRefusalMessage, applyStaffStatus } from '../orderPricing.ts';
import { ensureUniqueTokens, tokensInUse } from '../orderTokens.ts';
import { addSale, dropReturnedSales } from '../salesLedger.ts';
import { keepWaitingFlags } from '../stockHold.ts';
import {
  syncSaleLowStockToCatalog,
  validateAndReserveStockForOrder,
  adjustStockForCustomerEdit,
  releaseStockForOrder,
  finalizeStockForDeliveredOrder
} from '../stockReserve.ts';
import { sanitizeSeoSettings } from '../seoEngine.ts';
import { releasePromoUsage as releasePromoUsageOf } from '../promoRelease.ts';
import { normalizeComboItem } from '../../utils/combo.ts';
import { cleanDeliveryFee, deliveryFeeOf } from '../../utils/delivery.ts';
import { cleanPin } from '../../utils/deliveryPin.ts';
import { cleanEmail } from '../../utils/email.ts';
import { computePrice } from '../../utils/pricing.ts';
import { checkDiscountPercent, checkCategorySale } from '../../utils/priceSettings.ts';
import { assignProductCodes } from '../../utils/productCode.ts';
import { assignProductSlugs } from '../../utils/productSlug.ts';
import { customerAccountKeysFor, evaluatePromo, normalizePromoCode } from '../../utils/promos.ts';
import { cleanSocial } from '../../utils/social.ts';
import crypto from 'crypto';
import express from 'express';
import { createOrderCloudHold } from '../orderCloudHold.ts';
import { createCheckoutQueue, CheckoutBusyError } from '../checkoutQueue.ts';
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import { flushPendingImageUploads } from '../../db/supabaseStorage.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';
import {
  fetchRemoteCatalogVersion,
  fetchLiveCatalogFromSupabase,
  syncCatalogToSupabase,
  setProductStockInSupabase,
  saveSettingsAndVersionsToSupabase,
  rpcPlaceOrder,
  rpcEditOrCancelOrder,
  rpcStaffUpdateOrders,
  syncRepricedOrdersInSupabase,
  rpcSettlePayment,
  saveOrderPaymentsToSupabase,
  syncSalesLedgerAndPurgeOrdersInSupabase,
  syncDirectChatsToSupabase
} from '../../db/supabaseRepo.ts';

import { publicGroupsForRole, type CatalogViewerRole } from '../storeHelpers.ts';
import type { OrdersAndSyncRoutesDeps } from '../routeTypes.ts';
export type { OrdersAndSyncRoutesDeps };

export function registerOrdersAndSyncRoutes(app: any, deps: OrdersAndSyncRoutesDeps): Record<string, any> {
  const { purgeExpiredOrders, getSessionFromRequest, wasBlacklistedReason, clearSessionCookie, shared, persistShared, wasReplaced, customerStatsNow, publicSettings, requireRole, externalizePhotos, trash, broadcastRealtimeSync, SECRET_SETTING_KEYS, emailQueue, flushShared, flushSharedAsync, rejectIfBlacklistedSession, DEMO_ORDER_ID, findProduct, storeCustomerMessage, productExists, productNameOf, categoryOfProduct, pushToCloudAndWait, findCustomerByNumber } = deps;
  const saveDiskAsync = async (): Promise<boolean> =>
    typeof flushSharedAsync === 'function' ? await flushSharedAsync() : Boolean(flushShared());
  const lookupCustomerByNumber = (num: string) =>
    typeof findCustomerByNumber === 'function'
      ? findCustomerByNumber(num)
      : (shared.customers || []).find((c: any) => c && c.customerNumber === num) || null;
  let cachedGroupsGv = -1;
  let cachedGroupsRef: any = null;
  const cachedGroupsByRole = new Map<CatalogViewerRole, { groups: any[]; hash: string }>();
  const getRoleGroupsAndHash = (role: CatalogViewerRole): { groups: any[]; hash: string } => {
    const gvNow = Number(shared.gv) || 0;
    if (gvNow !== cachedGroupsGv || shared.groups !== cachedGroupsRef) {
      cachedGroupsGv = gvNow;
      cachedGroupsRef = shared.groups;
      cachedGroupsByRole.clear();
    }
    let entry = cachedGroupsByRole.get(role);
    if (!entry) {
      const groups = publicGroupsForRole(Array.isArray(shared.groups) ? shared.groups : [], role);
      let hash = String(gvNow);
      try {
        hash = crypto
          .createHash('sha1')
          .update(JSON.stringify(groups))
          .digest('hex')
          .slice(0, 12);
      } catch {
        hash = String(gvNow);
      }
      entry = { groups, hash };
      cachedGroupsByRole.set(role, entry);
    }
    return entry;
  };

  let cachedSettingsSv = -1;
  let cachedSettingsRef: any = null;
  let cachedPublicSettingsGuest: any = null;
  let cachedPublicSettingsService: any = null;
  let cachedPublicSettingsOwner: any = null;
  const memoizedPublicSettings = (isOwner: boolean, isStaff: boolean) => {
    const svNow = Number(shared.sv) || 0;
    if (svNow !== cachedSettingsSv || shared.settings !== cachedSettingsRef) {
      cachedSettingsSv = svNow;
      cachedSettingsRef = shared.settings;
      cachedPublicSettingsGuest = null;
      cachedPublicSettingsService = null;
      cachedPublicSettingsOwner = null;
    }
    if (isOwner) {
      if (!cachedPublicSettingsOwner) cachedPublicSettingsOwner = publicSettings(shared.settings, true, true);
      return cachedPublicSettingsOwner;
    }
    if (isStaff) {
      if (!cachedPublicSettingsService) cachedPublicSettingsService = publicSettings(shared.settings, false, true);
      return cachedPublicSettingsService;
    }
    if (!cachedPublicSettingsGuest) cachedPublicSettingsGuest = publicSettings(shared.settings, false, false);
    return cachedPublicSettingsGuest;
  };

  let lastChatPruneAt = 0;
  let lastSyncPurgeAt = 0;
  let cachedCustomerStatsAt = 0;
  let cachedCustomerStatsVal: any = null;
  let lastRemoteCatalogCheckAt = 0;
  let lastForceCatalogRefreshAt = 0;
  let liveCatalogRefreshInFlight: Promise<boolean> | null = null;

  const refreshLiveCatalogFromSupabase = async (opts: { force?: boolean } = {}): Promise<boolean> => {
    if (!isSupabaseConfigured()) return false;
    const now = Date.now();
    if (liveCatalogRefreshInFlight) return liveCatalogRefreshInFlight;
    if (opts.force) {
      if (now - lastForceCatalogRefreshAt < 2500) return false;
      lastForceCatalogRefreshAt = now;
    } else {
      if (now - lastRemoteCatalogCheckAt < 15_000) return false;
      lastRemoteCatalogCheckAt = now;
    }
    const task = (async () => {
      try {
        const localGv = Number(shared.gv) || 0;
        if (!opts.force) {
          const remoteGv = await fetchRemoteCatalogVersion();
          if (remoteGv === null || remoteGv <= localGv) return false;
        }
        const live = await fetchLiveCatalogFromSupabase();
        const prevJson = JSON.stringify(shared.groups || []);
        const nextJson = JSON.stringify(live.groups || []);
        const groupsChanged = prevJson !== nextJson;
        const remoteGv = live.gv !== null ? live.gv : localGv;
        if (!groupsChanged && remoteGv <= localGv) return false;
        shared.groups = live.groups;
        shared.gv = remoteGv > localGv ? remoteGv : (groupsChanged ? localGv + 1 : localGv);
        persistShared();
        broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
        console.log(`[supabase] refreshed live catalog (gv ${localGv} -> ${shared.gv}, ${live.groups.length} group(s), reason=${opts.force ? 'checkout-drift' : 'gv-behind'})`);
        return true;
      } catch (err) {
        console.warn('[supabase] live catalog refresh failed:', sanitizeErr(err));
        return false;
      } finally {
        liveCatalogRefreshInFlight = null;
      }
    })();
    liveCatalogRefreshInFlight = task;
    return task;
  };

  // O(1) memoized order indexes rebuilt only when shared.ov / shared.orders reference / length changes
  let orderIdxRef: any = null;
  let orderIdxOv = -1;
  let orderIdxLen = -1;
  let ordersByCustomerMap = new Map<string, any[]>();
  let orderIndexByIdMap = new Map<string, number>();
  let staffVisibleOrdersCache: any[] | null = null;
  let staffVisibleOrdersCacheAt = 0;

  const ensureOrderIndexes = () => {
    const ovNow = Number(shared.ov) || 0;
    const lenNow = Array.isArray(shared.orders) ? shared.orders.length : 0;
    if (orderIdxRef !== shared.orders || orderIdxOv !== ovNow || orderIdxLen !== lenNow) {
      ordersByCustomerMap = new Map<string, any[]>();
      orderIndexByIdMap = new Map<string, number>();
      staffVisibleOrdersCache = null;
      const list = Array.isArray(shared.orders) ? shared.orders : [];
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (!o) continue;
        if (o.id) orderIndexByIdMap.set(String(o.id), i);
        if (o.customerNumber) {
          const cn = String(o.customerNumber);
          let arr = ordersByCustomerMap.get(cn);
          if (!arr) {
            arr = [];
            ordersByCustomerMap.set(cn, arr);
          }
          arr.push(o);
        }
      }
      orderIdxRef = shared.orders;
      orderIdxOv = ovNow;
      orderIdxLen = lenNow;
    }
  };
  const invalidateOrderIndexes = () => {
    orderIdxOv = -1;
    orderIdxLen = -1;
    staffVisibleOrdersCache = null;
  };
  const ordersForCustomer = (cn: string): any[] => {
    if (!cn) return [];
    ensureOrderIndexes();
    return ordersByCustomerMap.get(cn) || [];
  };
  const findOrderIndexFast = (id: string): number => {
    ensureOrderIndexes();
    const idx = orderIndexByIdMap.get(String(id));
    if (idx !== undefined && shared.orders[idx]?.id === id) return idx;
    return shared.orders.findIndex((x: any) => x?.id === id);
  };
  const visibleOrdersForStaff = (nowMs: number): any[] => {
    ensureOrderIndexes();
    if (!staffVisibleOrdersCache || nowMs - staffVisibleOrdersCacheAt >= 5000) {
      staffVisibleOrdersCache = (shared.orders || []).filter((o: any) => !isHiddenFromStaff(o, nowMs));
      staffVisibleOrdersCacheAt = nowMs;
    }
    return staffVisibleOrdersCache;
  };

  app.get('/api/sync', (req: any, res: any) => {
    const nowMs = Date.now();
    if (nowMs - lastSyncPurgeAt >= 30_000) {
      lastSyncPurgeAt = nowMs;
      purgeExpiredOrders();
    }
    if (isSupabaseConfigured() && nowMs - lastRemoteCatalogCheckAt >= 15_000) {
      void refreshLiveCatalogFromSupabase({ force: false });
    }
    const session = getSessionFromRequest(req);
    const role = session?.role || 'customer';
    const customerNumber = session?.customerNumber || '';
    const blSession = !session ? wasBlacklistedReason(req) : { blacklisted: false, reason: '' };
    const replacedSession = !session && wasReplaced(req);
    if (!session && (blSession.blacklisted || replacedSession)) {
      clearSessionCookie(res);
    }

    const gv = Number(req.query.gv) || 0;
    const clientGh = typeof req.query.gh === 'string' ? req.query.gh.trim() : '';
    const sv = Number(req.query.sv) || 0;
    const ov = Number(req.query.ov) || 0;
    const mv = Number(req.query.mv) || 0;
    const cv = req.query.cv !== undefined ? Number(req.query.cv) : -1;

    if (Array.isArray(shared.directChats) && shared.directChats.length > 0 && nowMs - lastChatPruneAt >= 10_000) {
      lastChatPruneAt = nowMs;
      const prunedChats = pruneExpiredDirectChats(shared.directChats);
      if (prunedChats.removed > 0) {
        shared.directChats = prunedChats.threads;
        shared.cv = (shared.cv || 0) + 1;
        persistShared();
        if (isSupabaseConfigured()) {
          const chatsSnap = prunedChats.threads;
          const cvSnap = shared.cv || 0;
          enqueueSupabaseWrite('direct_chats_sync', () => syncDirectChatsToSupabase(chatsSnap, cvSnap), { label: 'pruneDirectChats' });
        }
      }
    }
    const serverCv = shared.cv || 0;
    const viewerRole: CatalogViewerRole = session ? ((role as CatalogViewerRole) || 'customer') : 'guest';
    const roleCatalog = session ? getRoleGroupsAndHash(viewerRole) : { groups: [], hash: '' };
    const serverGh = session ? roleCatalog.hash : '';

    // The product catalog is only for signed-in people (customer, manager, owner). A visitor without a valid session
    // gets the public shop settings (name, logo, colours) but no products; gv/ov/mv/cv are reported as -1 so that
    // unauthenticated callers cannot observe live store activity volume, and the first poll after signing in downloads state.
    const custAcct = role === 'customer' && customerNumber ? lookupCustomerByNumber(customerNumber) : null;
    const customerPinReady = role !== 'customer' || Boolean(custAcct?.loginPinHash);
    const out: any = {
      role,
      authenticated: Boolean(session),
      ...(!session && replacedSession ? { replaced: true } : {}),
      ...(!session && blSession.blacklisted ? { blacklisted: true, ...(blSession.reason ? { blacklistReason: blSession.reason } : {}) } : {}),
      gv: session ? shared.gv : -1,
      ...(session ? { gh: serverGh } : {}),
      sv: shared.sv,
      ov: session && customerPinReady ? shared.ov : -1,
      mv: session && customerPinReady ? (shared.mv || 0) : -1,
      cv: session && customerPinReady ? serverCv : -1
    };
    // Customer inbox: only the signed-in customer's own messages (by account number), whatever device or browser they use
    if (role === 'owner' && session) {
      if (!cachedCustomerStatsVal || nowMs - cachedCustomerStatsAt >= 1500) {
        cachedCustomerStatsVal = customerStatsNow();
        cachedCustomerStatsAt = nowMs;
      }
      out.customerStats = cachedCustomerStatsVal;
    }
    if (role === 'customer' && customerNumber && customerPinReady && (shared.mv || 0) !== mv) out.messages = messagesFor(shared.messages || [], customerNumber);
    if (session && customerPinReady && serverCv !== cv) {
      if (role === 'customer' && customerNumber) {
        const custThreads = findCustomerThreads(shared.directChats || [], customerNumber);
        out.customerChatThreads = custThreads;
        out.chatThread = custThreads[0] || null;
      } else if (role === 'owner' || role === 'service') {
        out.chatThreads = filterThreadsByChannel(
          shared.directChats || [],
          role === 'owner' ? 'owner' : 'manager'
        );
      }
    }
    const groupsMatch = shared.gv === gv && (!clientGh || clientGh === serverGh);
    if (session && shared.groups && !groupsMatch) out.groups = roleCatalog.groups;
    // the owner's or manager's first two polls after signing in always carry the settings (with private staff/owner fields)
    const isStaffRole = role === 'owner' || role === 'service';
    const staffAsk = isStaffRole && session && ((session as any).ownerSyncs = ((session as any).ownerSyncs || 0) + 1) <= 2;
    if (shared.settings && (shared.sv !== sv || staffAsk)) {
      out.settings = memoizedPublicSettings(role === 'owner', isStaffRole);
    }

    // Strictly isolate orders:
    // - Staff/Owner see all orders
    // - Customers (with a configured PIN) see ONLY their own orders (O(1) indexed)
    // - Guests or unconfigured-PIN legacy accounts see NO orders
    if (shared.ov !== ov) {
      if (role === 'owner' || role === 'service') {
        out.orders = visibleOrdersForStaff(nowMs);
      } else if (role === 'customer' && customerNumber && customerPinReady) {
        out.orders = ordersForCustomer(customerNumber);
      } else {
        out.orders = [];
      }
    }

    res.set('Cache-Control', 'no-store').json(out);
  });

  // A combo's price is ALWAYS the total of its parts (the phone cannot send a different one)
  const normalizeComboGroups = (groups: any[]): any[] =>
    groups.map((g) => (g && Array.isArray(g.items) ? { ...g, items: g.items.map((it: any) => normalizeComboItem(it)) } : g));

  // Owner Only: Publish catalog groups (accepts full `groups` array or compact `delta` against `baseGv`)
  app.put('/api/groups', requireRole('owner'), async (req: any, res: any) => {
    let rawGroups = req.body?.groups;
    const delta = req.body?.delta;
    // The phone says which catalog version its edit was based on. If another owner device saved since, this save would silently wipe that device's edits: refuse and let the phone reload.
    const baseGv = Number(req.body?.baseGv);
    if (Number.isFinite(baseGv) && baseGv > 0 && baseGv < (Number(shared.gv) || 0)) {
      return res.status(409).json({ ok: false, stale: true, gv: shared.gv, error: 'Products were changed on another device, so this save was not made. Your list has been refreshed; please make your change again.' });
    }
    if (!Array.isArray(rawGroups) && delta && typeof delta === 'object') {
      if (!Number.isFinite(baseGv) || baseGv !== (Number(shared.gv) || 0)) {
        return res.status(409).json({ ok: false, stale: true, gv: shared.gv, error: 'Products were changed on another device, so this save was not made. Your list has been refreshed; please make your change again.' });
      }
      const existingById = new Map<string, any>(
        (Array.isArray(shared.groups) ? shared.groups : []).map((g: any) => [String(g?.id || ''), g])
      );
      for (const delId of Array.isArray(delta.deletedGroupIds) ? delta.deletedGroupIds : []) {
        existingById.delete(String(delId));
      }
      for (const cg of Array.isArray(delta.changedGroups) ? delta.changedGroups : []) {
        if (cg?.id) existingById.set(String(cg.id), cg);
      }
      if (Array.isArray(delta.order) && delta.order.length > 0) {
        const ordered: any[] = [];
        const seen = new Set<string>();
        for (const idRaw of delta.order) {
          const gid = String(idRaw || '');
          if (gid && !seen.has(gid) && existingById.has(gid)) {
            seen.add(gid);
            ordered.push(existingById.get(gid));
          }
        }
        for (const [gid, g] of existingById.entries()) {
          if (!seen.has(gid)) ordered.push(g);
        }
        rawGroups = ordered;
      } else {
        rawGroups = Array.from(existingById.values());
      }
    }
    if (!Array.isArray(rawGroups)) return res.status(400).json({ ok: false, error: 'groups must be an array' });
    const prevGroups = shared.groups;
    const prevGv = shared.gv;

    const groups = normalizeComboGroups(rawGroups); // a combo's price is always the total of its parts
    const codedGroups = assignProductCodes(externalizePhotos(groups)).groups; // every product keeps/gets a unique code
    const nextGroups = assignProductSlugs(codedGroups as any).groups; // every product keeps/gets a unique clean URL slug
    const keptOut = keepWaitingFlags(shared.groups as any, nextGroups as any, shared.orders); // a product customers are waiting for stays 'out of stock' until Restock (which tells them)
    if (keptOut.length) console.warn(`[stock] catalog save tried to clear out-of-stock on ${keptOut.length} product(s) with waiting customers; kept`);
    shared.groups = nextGroups;
    shared.gv++;

    if (isSupabaseConfigured()) {
      try {
        await flushPendingImageUploads(15000);
        await syncCatalogToSupabase(shared.groups as any[], shared.gv);
      } catch (err) {
        console.warn('[supabase] /api/groups sync failed:', sanitizeErr(err));
        shared.groups = prevGroups;
        shared.gv = prevGv;
        return res.status(500).json({ ok: false, error: 'Could not save the catalog right now. Please try again.' });
      }
    }

    repriceOpenOrders();
    void trash.add(diffDeleted(prevGroups as any, nextGroups as any, 'owner')); // anything the owner deleted goes to the recycle bin first (local file, then the cloud)
    persistShared();
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    res.json({ ok: true, gv: shared.gv });
  });

  // Owner Only: Store settings
  const putSettingsHandler = async (req: express.Request, res: express.Response) => {
    const incoming = req.body?.settings;
    if (!incoming || typeof incoming !== 'object') {
      return res.status(400).json({ ok: false, error: 'settings must be an object' });
    }
    const isPartial = req.body?.partial === true;
    const baseSv = Number(req.body?.baseSv);
    // Reject stale full-object saves from outdated tabs/devices so they never clobber newer owner changes
    if (!isPartial && Number.isFinite(baseSv) && baseSv > 0 && baseSv < (Number(shared.sv) || 0)) {
      return res.status(409).json({
        ok: false,
        stale: true,
        sv: shared.sv,
        settings: publicSettings(shared.settings, true, true),
        error: 'Store settings were updated on another device. Your view has been refreshed.'
      });
    }

    // Strict allowlist of StoreSettings keys + length bounds so arbitrary unknown or megabyte fields cannot pollute shared.settings
    const ALLOWED_STORE_SETTING_KEYS = new Set([
      'shopName',
      'shopNameColor',
      'location',
      'logoUrl',
      'homeBannerUrl',
      'curvedTitle',
      'theme',
      'phone',
      'whatsapp',
      'email',
      'tiktokFb',
      'facebookUrl',
      'instagramUrl',
      'tiktokUrl',
      'deliveryFee',
      'deliveryInfo',
      'returnPolicy',
      'privacyNotice',
      'defaultDeliveryPhone',
      'deliveryDriverPhones',
      'isOwnerConfigured',
      'cardBgColor',
      'cardOrderButtonColor',
      'cardOrderButtonText',
      'cardButtonTextColor',
      'cardPriceColor',
      'cardTextColor',
      'discountPercent',
      'isDiscountActive',
      'homeTheme',
      'categorySale',
      'pageDecor',
      'customCategories',
      'removedCategoryIds',
      'removeAnimation',
      'removedAnimations',
      'disabledAnimationClasses',
      'hideChatbot',
      'categoryTree',
      'customGridPackId',
      'seo'
    ]);
    const SHORT_STRING_LIMITS: Record<string, number> = {
      shopName: 120,
      shopNameColor: 40,
      location: 200,
      phone: 40,
      whatsapp: 40,
      tiktokFb: 200,
      defaultDeliveryPhone: 40,
      cardBgColor: 40,
      cardOrderButtonColor: 40,
      cardOrderButtonText: 60,
      cardButtonTextColor: 40,
      cardPriceColor: 40,
      cardTextColor: 40,
      homeTheme: 80
    };
    const sanitized: any = {};
    for (const [k, v] of Object.entries(incoming)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (!ALLOWED_STORE_SETTING_KEYS.has(k)) continue;
      if (SHORT_STRING_LIMITS[k] !== undefined) {
        if (typeof v !== 'string') continue;
        sanitized[k] = v.slice(0, SHORT_STRING_LIMITS[k]);
        continue;
      }
      sanitized[k] = v;
    }
    SECRET_SETTING_KEYS.forEach((k: any) => delete sanitized[k]);
    delete sanitized.mailAppPassword;
    delete sanitized.recoveryEmail; // changed only by the checked Gmail connect or the verified e-mail code, never by a stale device
    delete sanitized.salesResetAt; // changed only by the owner sales reset endpoint, never by a stale device
    if (sanitized.deliveryDriverPhones !== undefined) {
      sanitized.deliveryDriverPhones = Array.isArray(sanitized.deliveryDriverPhones)
        ? sanitized.deliveryDriverPhones
            .filter((p: any) => typeof p === 'string')
            .map((p: string) => p.trim().slice(0, 32))
            .filter(Boolean)
            .slice(0, 30)
        : [];
    }
    if (sanitized.removedCategoryIds !== undefined) {
      sanitized.removedCategoryIds = Array.isArray(sanitized.removedCategoryIds)
        ? sanitized.removedCategoryIds
            .filter((id: any) => typeof id === 'string')
            .map((id: string) => id.trim().slice(0, 60))
            .filter(Boolean)
            .slice(0, 50)
        : [];
    }
    if (sanitized.customCategories !== undefined) {
      sanitized.customCategories = Array.isArray(sanitized.customCategories)
        ? sanitized.customCategories.slice(0, 40)
        : [];
    }
    for (const imgKey of ['logoUrl', 'homeBannerUrl'] as const) {
      if (sanitized[imgKey] !== undefined) {
        sanitized[imgKey] = typeof sanitized[imgKey] === 'string' ? sanitized[imgKey].slice(0, 8_000_000) : '';
      }
    }

    // The public contact e-mail is one clean address only (stops other text from being saved into it by mistake)
    if (sanitized.email !== undefined) {
      const e = String(sanitized.email ?? '').trim();
      if (e && !cleanEmail(e)) return res.status(400).json({ ok: false, error: 'The contact e-mail must be just one e-mail address, like name@gmail.com.' });
      sanitized.email = e;
    }

    // Social profile links: allow empty string or a valid http(s) URL only (blocks javascript:/data: links)
    for (const k of ['facebookUrl', 'instagramUrl', 'tiktokUrl'] as const) {
      if (sanitized[k] !== undefined) {
        const rawUrl = String(sanitized[k] ?? '').trim();
        if (!rawUrl) {
          sanitized[k] = '';
        } else {
          const safeUrl = cleanSocial(rawUrl);
          if (!safeUrl) {
            return res.status(400).json({ ok: false, error: `Please enter a valid http:// or https:// link for ${k}.` });
          }
          sanitized[k] = safeUrl;
        }
      }
    }

    // Delivery / return / privacy text shown to customers: plain text, kept short
    for (const k of ['deliveryInfo', 'returnPolicy', 'privacyNotice'] as const) {
      if (sanitized[k] !== undefined) sanitized[k] = typeof sanitized[k] === 'string' ? sanitized[k].slice(0, 1200) : '';
    }

    // The delivery fee: a whole number of rupees (0 = free). Anything else is refused, never silently changed.
    if (sanitized.deliveryFee !== undefined) {
      const fee = cleanDeliveryFee(sanitized.deliveryFee);
      if (fee === null) return res.status(400).json({ ok: false, error: 'The delivery fee must be a whole number of rupees from 0 to 10000 (0 = free delivery).' });
      sanitized.deliveryFee = fee;
    }

    // The two price settings (every new order is priced from them): checked, never silently changed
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

    if (sanitized.homeTheme !== undefined && typeof sanitized.homeTheme !== 'string') {
      delete sanitized.homeTheme;
    }

    // Festive & promotional page decoration settings (Owner -> Category Sales -> Decorate Page)
    if (sanitized.pageDecor !== undefined) {
      sanitized.pageDecor = sanitizePageDecor(sanitized.pageDecor);
    }

    // The category list is shared by the owner screen and the customer shop, so it is checked here before it is saved
    if (sanitized.categoryTree !== undefined) {
      const check = sanitizeCategoryTree(sanitized.categoryTree);
      if (!check.ok) return res.status(400).json({ ok: false, error: check.error });
      sanitized.categoryTree = check.tree;
    }

    // Owner toggle for stopping all storefront animations or individual CSS classes
    if (sanitized.removeAnimation !== undefined) {
      sanitized.removeAnimation = Boolean(sanitized.removeAnimation);
    }
    if (sanitized.disabledAnimationClasses !== undefined) {
      const raw = sanitized.disabledAnimationClasses;
      const clean: Record<string, boolean> = {};
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const [k, v] of Object.entries(raw)) {
          if (/^[a-zA-Z0-9_-]{2,80}$/.test(k) && v === true) clean[k] = true;
        }
      }
      sanitized.disabledAnimationClasses = clean;
    }
    if (sanitized.seo !== undefined) {
      sanitized.seo = sanitizeSeoSettings(sanitized.seo);
    }
    if (sanitized.customGridPackId !== undefined) {
      sanitized.customGridPackId = normalizeCustomGridPackId(sanitized.customGridPackId);
    }

    const prevSettings = shared.settings;
    const prevSv = shared.sv;
    const prevGv = shared.gv;
    const prevOrders = Array.isArray(shared.orders) ? shared.orders.map((ord: any) => ({ ...ord })) : shared.orders;
    const prevOv = shared.ov;

    const nameBefore = String(shared.settings?.shopName || '');
    shared.settings = { ...shared.settings, ...externalizePhotos(sanitized) };
    shared.sv++;
    const stockSyncedIds =
      sanitized.categorySale !== undefined
        ? syncSaleLowStockToCatalog(shared, prevSettings?.categorySale?.lowStockMap, shared.settings?.categorySale?.lowStockMap, findProduct)
        : [];
    const groupsStockChanged = stockSyncedIds.length > 0;
    if (groupsStockChanged) {
      shared.gv++;
    }
    repriceOpenOrders();

    if (isSupabaseConfigured()) {
      try {
        await flushPendingImageUploads(15000);
        await saveSettingsAndVersionsToSupabase(shared);
        if (groupsStockChanged) {
          for (const pid of stockSyncedIds) {
            const prod = findProduct(pid);
            if (prod) {
              await setProductStockInSupabase(
                pid,
                Boolean(prod.isOutOfStock),
                prod.oosCount,
                shared.gv,
                typeof prod.stockQty === 'number' ? prod.stockQty : null
              );
            }
          }
        }
      } catch (err) {
        console.warn('[supabase] /api/settings sync failed:', sanitizeErr(err));
        shared.settings = prevSettings;
        shared.sv = prevSv;
        shared.gv = prevGv;
        shared.orders = prevOrders;
        shared.ov = prevOv;
        return res.status(500).json({ ok: false, error: 'Could not save settings right now. Please try again.' });
      }
    }

    // a new shop name reaches mail that is still waiting (the next mail reads the name fresh anyway)
    if (sanitized.shopName !== undefined && String(shared.settings?.shopName || '') !== nameBefore) {
      const nameAfter = String(shared.settings?.shopName || '');
      try { emailQueue.rewritePendingSubjects((sub: any) => renameInSubject(sub, nameBefore, nameAfter)); } catch { /* best effort */ }
    }
    await saveDiskAsync();
    persistShared();
    broadcastRealtimeSync({
      sv: shared.sv,
      ...(groupsStockChanged ? { gv: shared.gv } : {}),
      type: groupsStockChanged ? 'sync' : 'settings'
    });
    res.json({
      ok: true,
      sv: shared.sv,
      ...(groupsStockChanged ? { gv: shared.gv } : {}),
      settings: publicSettings(shared.settings, true, true)
    });
  };
  app.put('/api/settings', requireRole('owner'), putSettingsHandler);

  let cachedCatalogRef: any = null;
  let cachedCatalogGv = -1;
  let cachedCatalogMap = new Map<string, any>();
  const getCatalogMap = (): Map<string, any> => {
    const gv = Number(shared.gv) || 0;
    if (cachedCatalogRef === shared.groups && cachedCatalogGv === gv) {
      return cachedCatalogMap;
    }
    const next = new Map<string, any>();
    for (const g of shared.groups || []) {
      const groupHidden = Boolean(g?.hidden);
      for (const it of g?.items || []) {
        if (it?.id) {
          next.set(String(it.id), {
            ...it,
            __cat: itemCategoryId(it, g),
            __sub: String(it.subcategory || g?.subcategory || ''),
            __hidden: groupHidden || Boolean(it.hidden)
          });
        }
      }
    }
    cachedCatalogMap = next;
    cachedCatalogRef = shared.groups;
    cachedCatalogGv = gv;
    return next;
  };

  // A customer's order is always priced by the SERVER from the catalog (the phone cannot set its own price)
  const priceCustomerItems = (items: any): any[] | null => {
    if (!Array.isArray(items) || items.length === 0) return null;
    const catalog = getCatalogMap();
    const out: any[] = [];
    for (const raw of items) {
      const product = catalog.get(String(raw?.productId));
      if (!product || product.__hidden) continue; // not in the shop (removed, hidden, or made up)
      let base = Number(product.price);
      if (raw?.comboPartId && Array.isArray(product.comboParts)) {
        const part = product.comboParts.find((p: any) => String(p?.id) === String(raw.comboPartId));
        if (!part) continue; // selected part no longer exists
        base = Number(part.price);
      }
      if (!isFinite(base) || base < 0) continue;
      const price = computePrice(base, product.__cat, shared.settings as any, Date.now(), { productId: String(product.id), subcategory: product.__sub }).price; // store discount or the category sale
      const quantity = Math.min(99, Math.max(1, Math.floor(Number(raw?.quantity) || 1)));
      out.push({ ...raw, price, quantity });
    }
    return out.length ? out : null;
  };

  // Strict variant for new customer orders: never silently drops a missing/hidden product from a multi-item order.
  const priceCustomerItemsChecked = (
    items: any
  ): { ok: true; items: any[] } | { ok: false; missingNames: string[]; empty: boolean } => {
    if (!Array.isArray(items) || items.length === 0) return { ok: false, missingNames: [], empty: true };
    const catalog = getCatalogMap();
    const out: any[] = [];
    const missingNames: string[] = [];
    for (const raw of items) {
      const product = catalog.get(String(raw?.productId));
      if (!product || product.__hidden) {
        const label = typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : 'This item';
        missingNames.push(label);
        continue;
      }
      let base = Number(product.price);
      if (raw?.comboPartId && Array.isArray(product.comboParts)) {
        const part = product.comboParts.find((p: any) => String(p?.id) === String(raw.comboPartId));
        if (!part) {
          const label = typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : String(product.name || 'This item');
          missingNames.push(label);
          continue;
        }
        base = Number(part.price);
      }
      if (!isFinite(base) || base < 0) {
        missingNames.push(String(product.name || 'This item'));
        continue;
      }
      const price = computePrice(base, product.__cat, shared.settings as any, Date.now(), { productId: String(product.id), subcategory: product.__sub }).price;
      const quantity = Math.min(99, Math.max(1, Math.floor(Number(raw?.quantity) || 1)));
      out.push({ ...raw, price, quantity });
    }
    if (missingNames.length > 0) return { ok: false, missingNames, empty: false };
    if (!out.length) return { ok: false, missingNames: [], empty: true };
    return { ok: true, items: out };
  };

  const formatMissingProductMessage = (names: string[]): string => {
    const clean = Array.from(new Set(names.map((n) => String(n || '').trim()).filter((n) => n && !/^(prod_|item-)/i.test(n))));
    if (clean.length === 1) {
      return `${clean[0]} is no longer available in the shop. We refreshed the catalog so you can browse what's available.`;
    }
    if (clean.length > 1) {
      return `${clean.slice(0, 3).join(', ')} are no longer available in the shop. We refreshed the catalog so you can browse what's available.`;
    }
    return "This item is no longer available in the shop. We refreshed the catalog so you can browse what's available.";
  };

  const isMissingProductRpcError = (rpcRes: any): boolean => {
    const errText = String(rpcRes?.error || '');
    return Number(rpcRes?.status) === 404 || /product\s+.+\s+no longer exists/i.test(errText);
  };

  const isOutOfStockRpcError = (rpcRes: any): boolean => {
    return String(rpcRes?.code || '') === 'OUT_OF_STOCK' || /out of stock/i.test(String(rpcRes?.error || ''));
  };

  const formatRpcPlaceOrderError = (rpcRes: any, orderItems: any[]): string => {
    if (isMissingProductRpcError(rpcRes)) {
      const match = /product\s+(\S+)\s+no longer exists/i.exec(String(rpcRes?.error || ''));
      const missingId = match ? match[1] : '';
      const matchedItem = missingId
        ? (Array.isArray(orderItems) ? orderItems.find((it: any) => String(it?.productId || '') === missingId) : null)
        : null;
      const label = matchedItem?.name ? String(matchedItem.name) : '';
      return formatMissingProductMessage(label ? [label] : (Array.isArray(orderItems) ? orderItems.map((it: any) => String(it?.name || '')).filter(Boolean) : []));
    }
    const names = (rpcRes as any)?.names;
    if (Array.isArray(names) && names.length) {
      return `${names.slice(0, 3).join(', ')} ${names.length > 1 ? 'are' : 'is'} out of stock right now, so the order was not placed.`;
    }
    return String(rpcRes?.error || 'Could not place the order right now.');
  };

  // Prices of orders that are NOT accepted yet follow the shop's current price, but only ever DOWN (a sale started after the customer ordered).
  // Once the manager accepts an order its prices are locked (acceptedAt) and nothing here touches it again.
  const currentUnitPrice = (productId: any, comboPartId?: any): number | null => {
    const product = getCatalogMap().get(String(productId));
    if (!product) return null;
    let base = Number(product.price);
    if (comboPartId && Array.isArray(product.comboParts)) {
      const part = product.comboParts.find((p: any) => String(p?.id) === String(comboPartId));
      if (!part) return null;
      base = Number(part.price);
    }
    if (!isFinite(base) || base < 0) return null;
    return computePrice(base, product.__cat, shared.settings as any, Date.now(), { productId: String(product.id), subcategory: product.__sub }).price;
  };
  const priceNow: PriceLookup = (id, partId) => currentUnitPrice(id, partId);
  const repriceOpenOrders = (): boolean => {
    let any = false;
    const repriced: any[] = [];
    const nowIso = new Date().toISOString();
    for (const o of shared.orders || []) {
      if (o?.status !== 'pending' || o.acceptedAt) continue;
      if (repriceOrderLower(o, priceNow)) {
        o.updatedAt = nowIso;
        any = true;
        repriced.push(o);
      }
    }
    if (any) {
      shared.ov++;
      const targetCustomerNumbers = [...new Set(repriced.map((o: any) => String(o?.customerNumber || '')).filter(Boolean))];
      broadcastRealtimeSync({ ov: shared.ov, type: 'orders', targetCustomerNumbers });
      if (isSupabaseConfigured()) {
        const snap = [...repriced];
        enqueueSupabaseWrite('reprice_open_orders', () => syncRepricedOrdersInSupabase(snap), { label: 'repriceOpenOrders' });
      }
    }
    return any;
  };

  const hasSaleInItems = (items: any[]): boolean => {
    const catalog = getCatalogMap();
    for (const raw of items || []) {
      const product = catalog.get(String(raw?.productId));
      if (!product) continue;
      let base = Number(product.price);
      if (raw?.comboPartId && Array.isArray(product.comboParts)) {
        const part = product.comboParts.find((p: any) => String(p?.id) === String(raw.comboPartId));
        if (part) base = Number(part.price);
      }
      if (computePrice(base, product.__cat, shared.settings as any, Date.now(), { productId: String(product.id), subcategory: product.__sub }).onSale) return true;
    }
    return false;
  };

  const accountKeysForOrder = (customerNumber: string, fallbackPhone?: string): string[] => {
    const num = String(customerNumber || '').trim();
    const acct = num ? lookupCustomerByNumber(num) : null;
    return customerAccountKeysFor(num, acct || (fallbackPhone ? { phone: fallbackPhone } : null));
  };

  const releasePromoUsage = (order: any) => releasePromoUsageOf(shared, order);

  // Order creation & updates
  registerPayments(app, { // [payments]
    getSession: (req) => getSessionFromRequest(req) as any, // [payments]
    guardCustomerSession: (req, res) => { // [payments]
      if (rejectIfBlacklistedSession(req as any, res as any)) return true;
      const s = getSessionFromRequest(req as any);
      if (s?.role === 'customer') {
        if (!s.customerNumber) {
          res.status(401).json({ ok: false, error: 'Please sign in with your customer account.' });
          return true;
        }
        const acct = lookupCustomerByNumber(String(s.customerNumber));
        if (!acct) {
          res.status(401).json({ ok: false, error: 'Customer account not found. Please sign in again.' });
          return true;
        }
        if (!acct.loginPinHash) {
          res.status(403).json({ ok: false, code: 'pin_setup_required', error: 'Please set your 6-digit login PIN first.' });
          return true;
        }
      }
      return false;
    }, // [payments]
    orders: () => shared.orders as any[], // [payments]
    getSettings: () => shared.settings, // [payments]
    commit: async (changedOrders?: any[], isSettledPaid?: boolean) => { // [payments]
      shared.ov++;
      if (!(await saveDiskAsync())) return false;
      if (isSupabaseConfigured() && Array.isArray(changedOrders) && changedOrders.length > 0) {
        try {
          if (isSettledPaid && changedOrders[0]?.payment) {
            const rpcRes = await rpcSettlePayment(
              changedOrders.map((o: any) => String(o.id)),
              changedOrders[0].payment,
              shared.ov
            );
            if (!rpcRes.ok && !rpcRes.skipped) return false;
          } else {
            await saveOrderPaymentsToSupabase(changedOrders, shared.ov);
          }
        } catch (err) {
          console.warn('[supabase] payment commit failed:', sanitizeErr(err));
          return false;
        }
      }
      const targetCustomerNumbers = Array.isArray(changedOrders)
        ? [...new Set(changedOrders.map((o: any) => String(o?.customerNumber || '')).filter(Boolean))]
        : undefined;
      broadcastRealtimeSync({ ov: shared.ov, type: 'orders', ...(targetCustomerNumbers?.length ? { targetCustomerNumbers } : {}) });
      return true;
    } // [payments]
  }); // [payments]
  const ORDER_GAP_MS = (process.env.ORDER_GAP_SECONDS !== undefined ? Math.max(0, Number(process.env.ORDER_GAP_SECONDS) || 0) : 5) * 1000; // tests set 0
  const lastOrderAt = new Map<string, number>();
  let trackedMaxOrdersRef: any = null;
  let trackedMaxOrderNum = 0;
  const getNextOrderNumber = (): number => {
    if (trackedMaxOrdersRef !== shared.orders) {
      let max = 0;
      for (const x of shared.orders || []) {
        const n = Number(x?.orderNumber) || 0;
        if (n > max) max = n;
      }
      trackedMaxOrdersRef = shared.orders;
      trackedMaxOrderNum = max;
    }
    trackedMaxOrderNum += 1;
    return trackedMaxOrderNum;
  };
  let cachedTokensRef: any = null;
  let cachedTokensOv = -1;
  let cachedTokenSet = new Set<string>();
  const getActiveTokensSet = (): Set<string> => {
    const ov = Number(shared.ov) || 0;
    if (cachedTokensRef !== shared.orders || cachedTokensOv !== ov) {
      cachedTokenSet = tokensInUse(shared.orders);
      cachedTokensRef = shared.orders;
      cachedTokensOv = ov;
    }
    return cachedTokenSet;
  };
  const recordLastOrderAt = (key: string, ts: number) => {
    lastOrderAt.set(key, ts);
    if (lastOrderAt.size > 10_000) {
      const expireBefore = ts - Math.max(ORDER_GAP_MS, 60_000);
      for (const [k, t] of lastOrderAt) {
        if (t < expireBefore) lastOrderAt.delete(k);
      }
      if (lastOrderAt.size > 10_000) {
        for (const k of lastOrderAt.keys()) {
          lastOrderAt.delete(k);
          if (lastOrderAt.size <= 8_000) break;
        }
      }
    }
  };
  const MAX_WAITING_ORDERS = Math.max(1, Number(process.env.MAX_WAITING_ORDERS) || 5);
  const checkoutQueue = createCheckoutQueue();

  const postOrdersHandler = async (req: express.Request, res: express.Response) => {
    if (rejectIfBlacklistedSession(req, res)) return;
    const session = getSessionFromRequest(req);
    if (!session) {
      return res.status(401).json({ ok: false, error: 'Authentication required to submit or modify orders.' });
    }
    if (session.role === 'customer') {
      const custAcct = lookupCustomerByNumber(session.customerNumber || '');
      if (custAcct && !custAcct.loginPinHash) {
        return res.status(403).json({ ok: false, error: 'Please finish setting your login password / PIN before placing or editing orders.' });
      }
    }

    const isStaffActor = session.role === 'owner' || session.role === 'service';
    const rawIncoming: any[] = Array.isArray(req.body?.orders) ? req.body.orders : [];
    const MAX_CUSTOMER_ORDER_BATCH = 20;
    if (!isStaffActor && rawIncoming.length > MAX_CUSTOMER_ORDER_BATCH) {
      return res.status(400).json({ ok: false, error: 'Too many orders in a single request.' });
    }
    // Customers never upload product photos via /api/orders (catalog images come from server-side pricing lookup).
    // Only staff/owner requests may externalize base64 images to disk/cloud storage.
    const incoming: any[] = rawIncoming.length
      ? (isStaffActor ? externalizePhotos(rawIncoming) : rawIncoming)
      : [];
    const hasPromoAttempt = incoming.some((x) => Boolean(x?.promoCode));
    // Avoid cloning all 10,000+ orders on the heap for normal customer checkouts; only snapshot lazily when needed
    let prevOrdersSnap: any[] | null = isStaffActor || !isSupabaseConfigured()
      ? shared.orders.map((ord: any) => ({ ...ord }))
      : null;
    const prevOvSnap = Number(shared.ov) || 0;
    const prevPvSnap = Number(shared.pv) || 0;
    const prevPromosSnap = (hasPromoAttempt || isStaffActor) && Array.isArray(shared.promos)
      ? shared.promos.map((p: any) => ({
          ...p,
          usedByCustomers: Array.isArray(p?.usedByCustomers) ? [...p.usedByCustomers] : [],
          usedByAccounts: Array.isArray(p?.usedByAccounts) ? [...p.usedByAccounts] : [],
          redemptions: Array.isArray(p?.redemptions) ? [...p.redemptions] : []
        }))
      : shared.promos;
    let changed = false;
    let catalogRefreshNeeded = false;
    let catalogRefreshed = false;
    const nowIso = new Date().toISOString();
    const acceptEvents: any[] = [];
    const packingEvents: any[] = [];
    const transitionEvents: { order: any; transition: 'out_for_delivery' | 'completed'; wasAccepted?: boolean }[] = [];
    const refused: Array<{ id: string; message: string }> = [];
    let forbiddenAttempts = 0;
    const syncedOrders: any[] = [];
    const pendingCreates: Array<{
      order: any;
      acctKeys: string[];
      requestedId: string;
      gapKey: string;
      prevLastOrderAt: number | null;
      hadPromo: boolean;
      stockBackup?: Map<string, any>;
      lowStockBackup?: Record<string, number> | null;
      stockMutation?: { groupsChanged?: boolean; settingsChanged?: boolean; touchedProductIds?: string[] };
    }> = [];
    const pendingEdits: Array<{ cur: any; updated: any; cancelNow: boolean; releasePromo: boolean; stockBackup?: Map<string, any>; lowStockBackup?: Record<string, number> | null }> = [];
    const staffUpdates: any[] = [];
    const repricedOnAccept: any[] = [];
    let stockGroupsChanged = false;
    let stockSettingsChanged = false;
    const stockTouchedIds = new Set<string>();
    const staffStockBackup = new Map<string, { stockQty: any; isOutOfStock: any; autoOutOfStock: any; saleStockManaged: any; oosCount: any }>();
    const prevLowStockMapSnap = shared.settings?.categorySale?.lowStockMap
      ? { ...shared.settings.categorySale.lowStockMap }
      : null;

    const snapshotProductForRollback = (bucket: Map<string, any>, pid: string) => {
      if (bucket.has(pid)) return;
      const p = findProduct(pid);
      if (!p) return;
      bucket.set(pid, {
        stockQty: p.stockQty,
        isOutOfStock: p.isOutOfStock,
        autoOutOfStock: p.autoOutOfStock,
        saleStockManaged: p.saleStockManaged,
        oosCount: p.oosCount
      });
    };
    const restoreProductSnapshot = (bucket: Map<string, any>, lowStockSnap: Record<string, number> | null) => {
      for (const [pid, snap] of bucket.entries()) {
        const p = findProduct(pid);
        if (!p) continue;
        if (snap.stockQty === undefined) delete p.stockQty; else p.stockQty = snap.stockQty;
        p.isOutOfStock = Boolean(snap.isOutOfStock);
        if (snap.autoOutOfStock === undefined) delete p.autoOutOfStock; else p.autoOutOfStock = snap.autoOutOfStock;
        if (snap.saleStockManaged === undefined) delete p.saleStockManaged; else p.saleStockManaged = snap.saleStockManaged;
        if (snap.oosCount === undefined) delete p.oosCount; else p.oosCount = snap.oosCount;
      }
      if (shared.settings?.categorySale) {
        if (lowStockSnap && Object.keys(lowStockSnap).length > 0) {
          shared.settings.categorySale.lowStockMap = { ...lowStockSnap };
        } else {
          delete shared.settings.categorySale.lowStockMap;
        }
      }
    };
    const recordStockMutation = (res: { groupsChanged?: boolean; settingsChanged?: boolean; touchedProductIds?: string[] }) => {
      if (res.groupsChanged) stockGroupsChanged = true;
      if (res.settingsChanged) stockSettingsChanged = true;
      for (const pid of res.touchedProductIds || []) stockTouchedIds.add(pid);
    };

    if (isStaffActor && incoming.length > 0 && isSupabaseConfigured()) {
      await flushPendingImageUploads(15000);
    }

    for (let o of incoming) {
      if (!o || !o.id) continue;
      if (DEMO_ORDER_ID.test(String(o.id))) continue;
      let idx = findOrderIndexFast(String(o.id));
      // Two phones can pick the same id in the same millisecond. The second customer's order must not be lost or merged:
      // it is saved under a new unique id (the customer's own later edits use the id the server hands back through sync).
      if (session.role === 'customer' && idx !== -1 && o.customerNumber === session.customerNumber && shared.orders[idx].customerNumber !== session.customerNumber) {
        o = { ...o, id: `${o.id}-${crypto.randomBytes(3).toString('hex')}` };
        idx = -1;
      }

      // Customer permissions: can only create or cancel their OWN orders
      if (session.role === 'customer') {
        if (o.customerNumber !== session.customerNumber) {
          forbiddenAttempts++;
          refused.push({ id: String(o.id), message: 'You can only manage orders belonging to your own account.' });
          continue;
        }
        if (idx !== -1) {
          const cur = shared.orders[idx];
          if (cur.customerNumber !== session.customerNumber) {
            forbiddenAttempts++;
            refused.push({ id: String(o.id), message: 'You can only manage orders belonging to your own account.' });
            continue;
          }
          if (o.status !== undefined && o.status !== 'pending' && o.status !== 'cancelled') {
            forbiddenAttempts++;
            refused.push({ id: String(o.id), message: 'Customers can only edit items or cancel their own pending orders.' });
            continue;
          }
          if (cur.status !== 'pending') {
            // Say why, so the phone can tell the customer instead of the order silently coming back
            if (!(o.status === 'cancelled' && cur.status === 'cancelled')) {
              const why: Record<string, string> = {
                accepted: 'The shop already accepted this order, so it can no longer be cancelled here. Please call the shop.',
                out_for_delivery: 'This order is already out for delivery, so it can no longer be cancelled. Please call the shop.',
                completed: 'This order is already delivered.',
                rejected: 'The shop could not accept this order.'
              };
              refused.push({ id: String(o.id), message: why[String(cur.status)] || 'This order can no longer be changed.' });
            }
            continue;
          }
          // Customer can only cancel or remove items. Removing never depends on the product still being in the shop.
          let editedItems: any[] | null;
          let cancelNow = o.status === 'cancelled';
          if (cancelNow) editedItems = cur.items;
          else {
            const key = (it: any) => `${it?.productId}|${it?.selectedSize || ''}|${it?.comboPartId || ''}`;
            const curByKey = new Map<string, any>((cur.items || []).map((it: any) => [key(it), it]));
            const priced = priceCustomerItems(o.items) || [];
            const keep: any[] = [];
            const seenKeys = new Set<string>();
            for (const raw of Array.isArray(o.items) ? o.items : []) {
              const k = key(raw);
              if (seenKeys.has(k)) continue;
              const old = curByKey.get(k);
              if (!old) continue; // a customer cannot add something new to an existing order
              seenKeys.add(k);
              const maxQty = Math.max(1, Math.floor(Number(old.quantity) || 1));
              const reqQty = Math.min(maxQty, Math.max(1, Math.floor(Number(raw?.quantity) || 1)));
              const re = priced.find((p: any) => key(p) === k);
              const lockedUnitPrice =
                re && Number.isFinite(Number(re.price)) && Number.isFinite(Number(old.price))
                  ? Math.min(Number(old.price), Number(re.price))
                  : Number(old.price);
              keep.push(
                re
                  ? { ...re, price: lockedUnitPrice, quantity: Math.min(maxQty, Math.max(1, Math.floor(Number(re.quantity) || reqQty))) }
                  : { ...old, quantity: reqQty }
              );
            }
            if (keep.length === 0) { cancelNow = true; editedItems = cur.items; } // every item removed = the order is cancelled
            else editedItems = keep;
          }
          if (!editedItems) continue;
          const nextSubtotal = editedItems.reduce((sum: number, it: any) => (it?.outOfStock ? sum : sum + (Number(it.price) || 0) * (Number(it.quantity) || 0)), 0);
          let nextPromoCode = cur.promoCode;
          let nextPromoDiscount = Math.min(nextSubtotal, Math.max(0, Number(cur.promoDiscount) || 0));
          let nextPromoFreeDelivery = Boolean(cur.promoFreeDelivery);
          let nextDeliveryCharge = cur.deliveryCharge;
          if (cancelNow) {
            releasePromoUsage(cur);
          } else if (cur.promoCode) {
            const promo = (Array.isArray(shared.promos) ? shared.promos : []).find((p: any) => normalizePromoCode(p?.code) === normalizePromoCode(cur.promoCode));
            const baseFee = Number(cur.deliveryCharge) > 0 ? Number(cur.deliveryCharge) : deliveryFeeOf(shared.settings);
            // this order's own use is already counted in usedCount; without taking it out, the last use of a limited code would fail on the order that holds it
            const promoForEdit = promo && !cur.promoUsageReleased ? { ...promo, usedCount: Math.max(0, (Number(promo.usedCount) || 0) - 1) } : promo;
            const ev = evaluatePromo({
              promo: promoForEdit,
              subtotal: nextSubtotal,
              hasSaleItem: hasSaleInItems(editedItems),
              deliveryFee: baseFee
            });
            if (ev.ok) {
              nextPromoDiscount = ev.promoDiscount;
              nextPromoFreeDelivery = ev.freeDelivery;
              nextDeliveryCharge = ev.freeDelivery ? 0 : cur.deliveryCharge;
            } else if (promo && promo.type === 'free_delivery' && cur.promoFreeDelivery && (!promo.minOrderAmount || nextSubtotal >= promo.minOrderAmount)) {
              nextPromoDiscount = 0;
              nextPromoFreeDelivery = true;
            } else {
              const hadFreeDeliveryPromo = Boolean(cur.promoFreeDelivery);
              releasePromoUsage(cur);
              nextPromoCode = undefined;
              nextPromoDiscount = 0;
              nextPromoFreeDelivery = false;
              if (hadFreeDeliveryPromo) {
                nextDeliveryCharge = baseFee;
              }
            }
          }
          const updatedOrder = {
            ...cur,
            items: editedItems,
            ...(cur.subtotalPrice !== undefined || nextPromoDiscount > 0 ? { subtotalPrice: nextSubtotal } : {}),
            ...(nextPromoCode ? { promoCode: nextPromoCode, promoDiscount: nextPromoDiscount, promoFreeDelivery: nextPromoFreeDelivery } : { promoCode: undefined, promoDiscount: undefined, promoFreeDelivery: undefined }),
            ...(cur.promoUsageReleased ? { promoUsageReleased: true } : {}),
            ...(nextDeliveryCharge !== undefined ? { deliveryCharge: nextDeliveryCharge } : {}),
            totalPrice: Math.max(0, nextSubtotal - nextPromoDiscount),
            status: cancelNow ? 'cancelled' : 'pending',
            pin: cleanPin(o.pin) ?? cur.pin,
            cancelledAt: cancelNow ? nowIso : cur.cancelledAt,
            updatedAt: nowIso
          };
          const editStockBackup = new Map<string, any>();
          const editLowStockBackup = shared.settings?.categorySale?.lowStockMap
            ? { ...shared.settings.categorySale.lowStockMap }
            : null;
          if (cur.stockReserved && typeof cur.stockReserved === 'object') {
            for (const pid of Object.keys(cur.stockReserved)) snapshotProductForRollback(editStockBackup, pid);
          }
          const stockEditRes = adjustStockForCustomerEdit(shared, cur, updatedOrder, cancelNow, findProduct);
          recordStockMutation(stockEditRes);
          shared.orders[idx] = updatedOrder;
          syncedOrders.push(updatedOrder);
          pendingEdits.push({
            cur,
            updated: updatedOrder,
            cancelNow,
            releasePromo: Boolean(cur.promoUsageReleased),
            ...(stockEditRes.changed ? { stockBackup: editStockBackup, lowStockBackup: editLowStockBackup } : {})
          });
        } else {
          const checkedItems = priceCustomerItemsChecked(o.items);
          if (!checkedItems.ok) {
            if (!checkedItems.empty) catalogRefreshNeeded = true;
            refused.push({
              id: String(o.id),
              message: checkedItems.empty
                ? 'Your order has no valid items. Please try again.'
                : formatMissingProductMessage(checkedItems.missingNames)
            });
            continue;
          }
          const pricedItems = checkedItems.items;
          // a product the shop marked out of stock cannot be ordered (an old screen, a saved cart or the chat may still offer it)
          const soldOut = pricedItems.map((it: any) => findProduct(String(it.productId))).filter((p: any) => p && p.isOutOfStock);
          if (soldOut.length) {
            refused.push({ id: String(o.id), message: `${soldOut.map((p: any) => p.name).slice(0, 3).join(', ')} ${soldOut.length > 1 ? 'are' : 'is'} out of stock right now, so the order was not placed. We are sorry! We will tell you when ${soldOut.length > 1 ? 'they are' : 'it is'} back.` });
            continue;
          }
          // 20 seconds between two orders of the same customer (O(1) customer bucket lookup)
          const gapKey = String(session.customerNumber);
          const custOrdersList = ordersForCustomer(gapKey);
          let lastAt = lastOrderAt.get(gapKey) || 0;
          if (!lastOrderAt.has(gapKey)) {
            const nowCeiling = Date.now() + 5000;
            for (const x of custOrdersList) {
              if (x && x.createdAt) {
                const t = Date.parse(String(x.createdAt)) || 0;
                if (t <= nowCeiling && t > lastAt) lastAt = t;
              }
            }
            if (lastAt > 0) recordLastOrderAt(gapKey, lastAt);
          }
          if (lastAt > 0 && Date.now() - lastAt < ORDER_GAP_MS) {
            const secs = Math.ceil((ORDER_GAP_MS - (Date.now() - lastAt)) / 1000);
            refused.push({ id: String(o.id), message: `${secs} second${secs === 1 ? '' : 's'} left before the next order.` });
            continue;
          }

          // a customer cannot pile up orders the shop has not answered yet (keeps stock and the owner's list from being flooded)
          let waiting = 0;
          for (const x of custOrdersList) {
            if (x && x.status === 'pending') waiting++;
          }
          if (waiting >= MAX_WAITING_ORDERS) {
            refused.push({ id: String(o.id), message: `You already have ${waiting} orders waiting for the shop to accept. Please wait for them to be answered before placing another.` });
            continue;
          }

          const subtotal = pricedItems.reduce((sum: number, it: any) => sum + it.price * it.quantity, 0);
          const shopFee = deliveryFeeOf(shared.settings);
          const wantedCode = normalizePromoCode(o.promoCode);
          let promoFields: Record<string, any> = {};
          let finalTotal = subtotal;
          let finalDelivery = shopFee;
          const acctKeys = accountKeysForOrder(String(session.customerNumber || ''), String(o.phone || ''));

          const nextOrderNumber = getNextOrderNumber();

          let matchedPromo: any = null;
          let matchedPromoEval: any = null;
          if (wantedCode) {
            if (!session.customerNumber) {
              refused.push({ id: String(o.id), message: 'Please sign in with your customer account to apply a promo code.' });
              continue;
            }
            const promo = (Array.isArray(shared.promos) ? shared.promos : []).find(
              (p: any) => normalizePromoCode(p?.code) === wantedCode
            );
            const ev = evaluatePromo({
              promo,
              subtotal,
              hasSaleItem: hasSaleInItems(pricedItems),
              deliveryFee: shopFee,
              customerNumber: session.customerNumber,
              customerAccountKeys: acctKeys,
              orders: custOrdersList
            });
            if (!ev.ok) {
              refused.push({ id: String(o.id), message: ev.reason });
              continue;
            }
            matchedPromo = promo;
            matchedPromoEval = ev;
            finalTotal = ev.finalSubtotal;
            finalDelivery = ev.finalDeliveryFee;
            promoFields = {
              subtotalPrice: subtotal,
              promoCode: ev.code,
              promoDiscount: ev.promoDiscount,
              promoFreeDelivery: ev.freeDelivery
            };
          }

          // Option B: validate live limited stock and reserve atomically before committing promo or order
          const createStockBackup = new Map<string, any>();
          const createLowStockBackup = shared.settings?.categorySale?.lowStockMap
            ? { ...shared.settings.categorySale.lowStockMap }
            : null;
          for (const it of pricedItems) {
            if (it?.productId) snapshotProductForRollback(createStockBackup, String(it.productId));
          }
          const stockReserveDraft: any = { items: pricedItems };
          const stockReserveRes = validateAndReserveStockForOrder(shared, stockReserveDraft, findProduct);
          if (!stockReserveRes.ok) {
            refused.push({ id: String(o.id), message: stockReserveRes.error || 'Not enough stock left for this order.' });
            continue;
          }
          if (!isSupabaseConfigured()) {
            recordStockMutation(stockReserveRes);
          }

          if (matchedPromo && matchedPromoEval) {
            matchedPromo.usedCount = (Number(matchedPromo.usedCount) || 0) + 1;
            if (!Array.isArray(matchedPromo.usedByCustomers)) matchedPromo.usedByCustomers = [];
            if (session.customerNumber && !matchedPromo.usedByCustomers.includes(session.customerNumber)) {
              matchedPromo.usedByCustomers.push(session.customerNumber);
            }
            if (!Array.isArray(matchedPromo.usedByAccounts)) matchedPromo.usedByAccounts = [];
            for (const k of acctKeys) {
              if (!matchedPromo.usedByAccounts.includes(k)) matchedPromo.usedByAccounts.push(k);
            }
            if (!Array.isArray(matchedPromo.redemptions)) matchedPromo.redemptions = [];
            matchedPromo.redemptions.push({
              customerNumber: String(session.customerNumber),
              accountKeys: acctKeys,
              orderId: String(o.id),
              orderNumber: nextOrderNumber,
              discountAmount: matchedPromoEval.promoDiscount,
              freeDelivery: matchedPromoEval.freeDelivery,
              redeemedAt: nowIso
            });
            matchedPromo.updatedAt = nowIso;
            shared.pv = (Number(shared.pv) || 0) + 1;
          }

          const prevLastOrderAtVal = lastOrderAt.has(gapKey) ? (lastOrderAt.get(gapKey) ?? null) : null;
          recordLastOrderAt(gapKey, Date.now());
          // a token is never shared by two orders: the server checks all orders, the phone only knows its own
          const tk = ensureUniqueTokens(pricedItems, o.orderToken, getActiveTokensSet());
          const createdOrder = {
            id: String(o.id),
            ...(typeof o.customerName === 'string' ? { customerName: o.customerName.slice(0, 120) } : {}),
            ...(typeof o.phone === 'string' ? { phone: o.phone.slice(0, 40) } : {}),
            ...(typeof o.district === 'string' ? { district: o.district.slice(0, 80) } : {}),
            ...(typeof o.municipality === 'string' ? { municipality: o.municipality.slice(0, 80) } : {}),
            ...(typeof o.wardNo === 'string' || typeof o.wardNo === 'number' ? { wardNo: String(o.wardNo).slice(0, 20) } : {}),
            ...(typeof o.place === 'string' ? { place: o.place.slice(0, 200) } : {}),
            createdAt: nowIso,
            orderToken: tk.orderToken,
            items: tk.items,
            ...promoFields,
            ...(stockReserveDraft.stockReserved ? { stockReserved: stockReserveDraft.stockReserved, stockReleased: false } : {}),
            totalPrice: finalTotal,
            deliveryCharge: finalDelivery, // the shop's fee now; a number sent by the phone is never used
            customerNumber: session.customerNumber,
            payment: undefined, // [payments] a phone can never say "I paid"
            pin: cleanPin(o.pin),
            status: 'pending',
            assignedRider: undefined,
            deliveredAt: undefined,
            cancelledAt: undefined,
            orderNumber: nextOrderNumber,
            updatedAt: nowIso
          };
          shared.orders.unshift(createdOrder);
          syncedOrders.push(createdOrder);
          pendingCreates.push({
            order: createdOrder,
            acctKeys,
            requestedId: String(o.id),
            gapKey,
            prevLastOrderAt: prevLastOrderAtVal,
            hadPromo: Boolean(matchedPromo && matchedPromoEval),
            ...(stockReserveRes.changed ? { stockBackup: createStockBackup, lowStockBackup: createLowStockBackup, stockMutation: stockReserveRes } : {})
          });
        }
        changed = true;
        continue;
      }

      // Staff/Owner permissions: can accept, assign riders, mark completed
      if (session.role === 'owner' || session.role === 'service') {
        if (idx !== -1) {
          const prevOrder = shared.orders[idx];
          const oldStatus = prevOrder.status;
          // Staff can move an order along and note the delivery; they cannot rewrite what was bought, the prices or whose order it is
          const VALID_STATUS = ['pending', 'accepted', 'out_for_delivery', 'completed', 'cancelled', 'rejected', 'returned'];
          if (o.status !== undefined && !VALID_STATUS.includes(o.status)) continue;
          // another manager already moved it on (or the order is final): a late tap changes nothing, and the phone is told why
          if (o.status !== undefined && ((session.role === 'service' && !serviceMoveAllowed(prevOrder, o.status)) || !staffMoveAllowed(prevOrder, o.status))) {
            refused.push({ id: String(o.id), message: staffRefusalMessage(prevOrder) });
            continue;
          }
          const STAFF_FIELDS = ['status', 'packingAt', 'driverId', 'assignedDriverId', 'assignedRider', 'deliveredAt', 'cancelledAt', 'serviceNotes', 'orderToken', 'place'];
          const staffPatch: any = {};
          for (const k of STAFF_FIELDS) if (o[k] !== undefined) staffPatch[k] = o[k];
          if (staffPatch.place !== undefined) {
            staffPatch.place = typeof staffPatch.place === 'string' ? staffPatch.place.trim().slice(0, 300) : '';
          }
          if (staffPatch.serviceNotes !== undefined) {
            staffPatch.serviceNotes = Array.isArray(staffPatch.serviceNotes)
              ? staffPatch.serviceNotes.filter((n: any) => typeof n === 'string').map((n: string) => n.slice(0, 400)).slice(0, 40)
              : prevOrder.serviceNotes;
          }
          if (staffPatch.place !== undefined || staffPatch.serviceNotes !== undefined || staffPatch.status !== undefined) {
            staffPatch.lastStaffModifiedBy = `${session.role}:${String(session.userId || session.role)}`;
            staffPatch.lastStaffModifiedAt = nowIso;
          }
          const newStatus = staffPatch.status !== undefined ? staffPatch.status : oldStatus;
          if (oldStatus === 'pending' && newStatus === 'accepted') {
            acceptEvents.push({ ...prevOrder, ...staffPatch, acceptedAt: prevOrder.acceptedAt || nowIso });
          } else if (oldStatus !== 'out_for_delivery' && newStatus === 'out_for_delivery') {
            transitionEvents.push({
              order: { ...prevOrder, ...staffPatch },
              transition: 'out_for_delivery',
              wasAccepted: oldStatus === 'accepted' || Boolean(prevOrder.acceptedAt)
            });
          } else if (oldStatus !== 'completed' && newStatus === 'completed') {
            transitionEvents.push({ order: { ...prevOrder, ...staffPatch }, transition: 'completed' });
          }
          if (!prevOrder.packingAt && staffPatch.packingAt && oldStatus === 'accepted' && newStatus === 'accepted') packingEvents.push({ ...prevOrder, ...staffPatch });
          const merged: any = { ...shared.orders[idx], ...staffPatch, updatedAt: nowIso };
          if (
            (oldStatus === 'pending' || oldStatus === 'accepted' || oldStatus === 'out_for_delivery') &&
            (newStatus === 'rejected' || newStatus === 'cancelled')
          ) {
            releasePromoUsage(merged);
          }
          // Option B stock lifecycle on staff transitions:
          // - Delivered (completed): finalize reservation so later returns never auto-restock without owner action
          // - Cancelled / Rejected (before delivery): restore reserved stock unless declined for out_of_stock
          if (oldStatus !== 'completed' && newStatus === 'completed') {
            finalizeStockForDeliveredOrder(merged);
          } else if (
            (oldStatus === 'pending' || oldStatus === 'accepted' || oldStatus === 'out_for_delivery') &&
            (newStatus === 'cancelled' || newStatus === 'rejected')
          ) {
            if (merged.stockReserved && typeof merged.stockReserved === 'object') {
              for (const pid of Object.keys(merged.stockReserved)) snapshotProductForRollback(staffStockBackup, pid);
            }
            const relRes = releaseStockForOrder(shared, merged, findProduct, { reason: merged.rejectReason });
            recordStockMutation(relRes);
          }
          const repriced = applyStaffStatus(prevOrder, merged, priceNow, nowIso); // first acceptance takes the current (lowest) price and locks it
          if (repriced) repricedOnAccept.push(merged);
          shared.orders[idx] = merged;

          const dbPatch: Record<string, any> = { id: String(merged.id) };
          if (staffPatch.status !== undefined) dbPatch.status = merged.status;
          if (merged.packingAt !== prevOrder.packingAt) dbPatch.packingAt = merged.packingAt;
          if (merged.acceptedAt !== prevOrder.acceptedAt) dbPatch.acceptedAt = merged.acceptedAt;
          if (merged.dispatchedAt !== prevOrder.dispatchedAt) dbPatch.dispatchedAt = merged.dispatchedAt;
          if (merged.deliveredAt !== prevOrder.deliveredAt) dbPatch.deliveredAt = merged.deliveredAt;
          if (merged.cancelledAt !== prevOrder.cancelledAt) dbPatch.cancelledAt = merged.cancelledAt;
          if (staffPatch.assignedRider !== undefined) dbPatch.assignedRider = merged.assignedRider ?? null;
          if (staffPatch.assignedDriverId !== undefined) dbPatch.assignedDriverId = merged.assignedDriverId ?? null;
          if (staffPatch.driverId !== undefined || merged.tracking !== undefined) {
            dbPatch.tracking = {
              ...(merged.tracking || {}),
              ...(staffPatch.driverId !== undefined ? { driverId: staffPatch.driverId || null } : {})
            };
          }
          if (staffPatch.orderToken !== undefined) dbPatch.orderToken = merged.orderToken ?? null;
          if (staffPatch.place !== undefined) dbPatch.place = merged.place ?? null;
          if (merged.serviceNotes !== prevOrder.serviceNotes) dbPatch.serviceNotes = merged.serviceNotes;
          if (merged.totalPrice !== prevOrder.totalPrice) dbPatch.totalPrice = merged.totalPrice;
          if (merged.subtotalPrice !== prevOrder.subtotalPrice) dbPatch.subtotalPrice = merged.subtotalPrice;
          staffUpdates.push(dbPatch);
        } else {
          refused.push({ id: String(o.id), message: 'Order was not found on the server (it may have expired or been removed).' });
          continue;
        }
        changed = true;
      }
    }

    let committedCount = 0;
    const committedProductIds = new Set<string>();
    const rollbackPendingCreate = (pc: (typeof pendingCreates)[number]) => {
      const co = pc.order;
      shared.orders = shared.orders.filter((x: any) => x !== co);
      invalidateOrderIndexes();
      const si = syncedOrders.indexOf(co);
      if (si !== -1) syncedOrders.splice(si, 1);
      releasePromoUsage(co);
      if (pc.prevLastOrderAt === null) lastOrderAt.delete(pc.gapKey);
      else lastOrderAt.set(pc.gapKey, pc.prevLastOrderAt);
      if (pc.stockBackup) {
        const overlapsCommitted = Array.from(pc.stockBackup.keys()).some((pid) => committedProductIds.has(pid));
        if (overlapsCommitted) {
          recordStockMutation(releaseStockForOrder(shared, co, findProduct, { force: true }));
        } else {
          restoreProductSnapshot(pc.stockBackup, pc.lowStockBackup ?? null);
        }
      }
    };

    if (changed) {
      invalidateOrderIndexes();
      if (isSupabaseConfigured()) {
        // Persist creates & edits via bounded concurrency gate into atomic PostgreSQL RPCs
        for (const pc of pendingCreates) {
          const co = pc.order;
          try {
            const rpcRes = await checkoutQueue.run(() => rpcPlaceOrder({
              id: co.id,
              customerNumber: co.customerNumber,
              customerName: co.customerName,
              phone: co.phone,
              district: co.district,
              municipality: co.municipality,
              wardNo: co.wardNo,
              place: co.place ?? null,
              pin: co.pin ?? null,
              subtotalPrice: co.subtotalPrice ?? null,
              promoCode: co.promoCode ?? null,
              promoDiscount: co.promoDiscount ?? 0,
              promoFreeDelivery: Boolean(co.promoFreeDelivery),
              totalPrice: co.totalPrice,
              deliveryCharge: co.deliveryCharge,
              orderToken: co.orderToken ?? null,
              accountKeys: pc.acctKeys,
              items: co.items || [],
              nowIso
            }));
            if (!rpcRes.skipped && !rpcRes.ok) {
              rollbackPendingCreate(pc);
              if (isMissingProductRpcError(rpcRes) || isOutOfStockRpcError(rpcRes)) {
                catalogRefreshNeeded = true;
              }
              refused.push({ id: pc.requestedId, message: formatRpcPlaceOrderError(rpcRes, co.items || []) });
            } else {
              committedCount++;
              if (pc.stockMutation) {
                recordStockMutation(pc.stockMutation);
                for (const pid of pc.stockMutation.touchedProductIds || []) committedProductIds.add(pid);
              }
              if (!rpcRes.skipped && rpcRes.ok) {
                const oldId = co.id;
                if (rpcRes.orderId && rpcRes.orderId !== co.id) {
                  co.id = rpcRes.orderId;
                  invalidateOrderIndexes();
                }
                if (rpcRes.orderNumber != null) co.orderNumber = Number(rpcRes.orderNumber);
                if (co.promoCode) {
                  const pr = (shared.promos || []).find((p: any) => normalizePromoCode(p?.code) === normalizePromoCode(co.promoCode));
                  const red = pr?.redemptions?.find((r: any) => String(r?.orderId || '') === String(oldId));
                  if (red) {
                    red.orderId = co.id;
                    if (rpcRes.orderNumber != null) red.orderNumber = Number(rpcRes.orderNumber);
                  }
                }
              }
            }
          } catch (err) {
            rollbackPendingCreate(pc);
            if (err instanceof CheckoutBusyError) {
              res.setHeader('Retry-After', String(err.retryAfterSeconds));
              return res.status(err.status).json({ ok: false, busy: true, error: err.message });
            }
            console.warn('[supabase] rpcPlaceOrder failed:', sanitizeErr(err));
            refused.push({ id: pc.requestedId, message: 'Could not place the order right now. Please try again.' });
          }
        }

        for (const pe of pendingEdits) {
          const uo = pe.updated;
          try {
            const rpcRes = await checkoutQueue.run(() => rpcEditOrCancelOrder({
              orderId: uo.id,
              customerNumber: session.customerNumber,
              cancel: pe.cancelNow,
              releasePromo: pe.releasePromo,
              items: uo.items || [],
              subtotalPrice: uo.subtotalPrice ?? uo.totalPrice,
              promoCode: uo.promoCode ?? null,
              promoDiscount: uo.promoDiscount ?? 0,
              promoFreeDelivery: Boolean(uo.promoFreeDelivery),
              deliveryCharge: uo.deliveryCharge,
              totalPrice: uo.totalPrice,
              pin: uo.pin ?? null,
              cancelledAt: uo.cancelledAt ?? null,
              nowIso
            }));
            if (!rpcRes.skipped && !rpcRes.ok) {
              const idxRestore = shared.orders.findIndex((x: any) => x.id === uo.id);
              if (idxRestore !== -1) shared.orders[idxRestore] = pe.cur;
              if (pe.stockBackup) restoreProductSnapshot(pe.stockBackup, pe.lowStockBackup ?? null);
              invalidateOrderIndexes();
              const si = syncedOrders.indexOf(uo);
              if (si !== -1) syncedOrders.splice(si, 1);
              shared.promos = prevPromosSnap;
              shared.pv = prevPvSnap;
              refused.push({ id: String(uo.id), message: rpcRes.error || 'This order can no longer be changed.' });
            } else {
              committedCount++;
            }
          } catch (err) {
            const idxRestore = shared.orders.findIndex((x: any) => x.id === uo.id);
            if (idxRestore !== -1) shared.orders[idxRestore] = pe.cur;
            if (pe.stockBackup) restoreProductSnapshot(pe.stockBackup, pe.lowStockBackup ?? null);
            invalidateOrderIndexes();
            const si = syncedOrders.indexOf(uo);
            if (si !== -1) syncedOrders.splice(si, 1);
            shared.promos = prevPromosSnap;
            shared.pv = prevPvSnap;
            if (err instanceof CheckoutBusyError) {
              res.setHeader('Retry-After', String(err.retryAfterSeconds));
              return res.status(err.status).json({ ok: false, busy: true, error: err.message });
            }
            console.warn('[supabase] rpcEditOrCancelOrder failed:', sanitizeErr(err));
            refused.push({ id: String(uo.id), message: 'Could not update the order right now. Please try again.' });
          }
        }

        if (staffUpdates.length > 0) {
          try {
            const staffRes = await rpcStaffUpdateOrders(staffUpdates, session.role, session.userId || session.role);
            if (!staffRes.skipped && !staffRes.ok) {
              if (prevOrdersSnap) shared.orders = prevOrdersSnap;
              if (staffStockBackup.size > 0) restoreProductSnapshot(staffStockBackup, prevLowStockMapSnap);
              shared.ov = prevOvSnap;
              shared.pv = prevPvSnap;
              shared.promos = prevPromosSnap;
              invalidateOrderIndexes();
              return res.status(409).json({ ok: false, error: staffRes.error || 'Could not update orders right now.' });
            }
            if (repricedOnAccept.length > 0) {
              await syncRepricedOrdersInSupabase(repricedOnAccept);
            }
            committedCount += staffUpdates.length;
          } catch (err) {
            console.warn('[supabase] rpcStaffUpdateOrders failed:', sanitizeErr(err));
            if (prevOrdersSnap) shared.orders = prevOrdersSnap;
            if (staffStockBackup.size > 0) restoreProductSnapshot(staffStockBackup, prevLowStockMapSnap);
            shared.ov = prevOvSnap;
            shared.pv = prevPvSnap;
            shared.promos = prevPromosSnap;
            invalidateOrderIndexes();
            return res.status(500).json({ ok: false, error: 'Could not save the order update right now. Please try again.' });
          }
        }
      } else {
        committedCount = pendingCreates.length + pendingEdits.length + staffUpdates.length;
      }

      if (committedCount === 0) {
        shared.pv = prevPvSnap;
        shared.promos = prevPromosSnap;
        changed = false;
      }
    }

    if (catalogRefreshNeeded) {
      if (isSupabaseConfigured()) {
        await refreshLiveCatalogFromSupabase({ force: true });
      }
      catalogRefreshed = true;
    }

    if (changed) {
      shared.ov++;
      if (stockGroupsChanged) shared.gv = (Number(shared.gv) || 0) + 1;
      if (stockSettingsChanged) shared.sv = (Number(shared.sv) || 0) + 1;
      invalidateOrderIndexes();
      // When Supabase PostgreSQL has already committed the order transactionally, coalesce local JSON mirror flushes in the background
      // so 1,000+ simultaneous checkouts do not block waiting on full-array JSON serialization.
      if (isSupabaseConfigured()) {
        if (res.locals) res.locals.cloudCommitted = true;
      }
      if (isSupabaseConfigured() && !isStaffActor && pendingCreates.length + pendingEdits.length > 0) {
        persistShared();
      } else if (!(await saveDiskAsync())) {
        if (prevOrdersSnap) shared.orders = prevOrdersSnap;
        shared.ov = prevOvSnap;
        shared.pv = prevPvSnap;
        shared.promos = prevPromosSnap;
        invalidateOrderIndexes();
        return res.status(500).json({ ok: false, error: 'Could not save the order right now. Please try again.' });
      }
      const orderCustomerNumbers = [
        ...new Set(
          [...syncedOrders, ...(staffUpdates.length ? shared.orders.filter((x: any) => staffUpdates.some((u: any) => u.id === String(x?.id))) : [])]
            .map((x: any) => String(x?.customerNumber || ''))
            .filter(Boolean)
        )
      ];
      if (isSupabaseConfigured() && (stockGroupsChanged || stockSettingsChanged)) {
        const touchedSnapshot = Array.from(stockTouchedIds);
        const gvSnap = shared.gv;
        enqueueSupabaseWrite(
          'stock_reserve_sync',
          async () => {
            for (const pid of touchedSnapshot) {
              const p = findProduct(pid);
              if (p) {
                await setProductStockInSupabase(
                  pid,
                  Boolean(p.isOutOfStock),
                  p.oosCount,
                  gvSnap,
                  typeof p.stockQty === 'number' ? p.stockQty : null
                );
              }
            }
            if (stockSettingsChanged) {
              await saveSettingsAndVersionsToSupabase(shared);
            }
          },
          { label: 'stockReserveSync' }
        );
      }
      broadcastRealtimeSync({
        ov: shared.ov,
        type: 'orders',
        ...(orderCustomerNumbers.length > 0 ? { targetCustomerNumbers: orderCustomerNumbers } : {})
      });
      if (stockGroupsChanged || stockSettingsChanged) {
        broadcastRealtimeSync({
          ...(stockGroupsChanged ? { gv: shared.gv } : {}),
          ...(stockSettingsChanged ? { sv: shared.sv } : {}),
          type: stockGroupsChanged && stockSettingsChanged ? 'sync' : stockGroupsChanged ? 'groups' : 'settings'
        });
      }

      // "Accepted": the customer is told their order was accepted (message in the customer inbox + push notification)
      if (acceptEvents.length > 0) {
        const groupedAccept = new Map<string, any[]>();
        for (const ao of acceptEvents) {
          if (!ao.customerNumber) continue;
          const k = String(ao.customerNumber);
          const list = groupedAccept.get(k);
          if (list) list.push(ao);
          else groupedAccept.set(k, [ao]);
        }
        for (const [customerNumber, list] of groupedAccept.entries()) {
          const orderNums = list.map((o: any) => Number(o.orderNumber) || 0).filter((n: number) => n > 0).sort((a: number, b: number) => a - b);
          const ids = list.map((o: any) => String(o.id)).sort();
          const num = orderNums[0] || list[0]?.orderNumber || 1;
          const shop = String(shared.settings?.shopName || 'The shop').trim();
          const itemNames = Array.from(new Set(list.flatMap((o: any) => (Array.isArray(o?.items) ? o.items : [])).map((it: any) => String(it?.name || '').trim()).filter(Boolean)));
          const what = itemNames.length ? itemNames.slice(0, 2).join(', ') + (itemNames.length > 2 ? ` +${itemNames.length - 2} more` : '') : shop;
          const title = list.length <= 1 ? `Your order #${num} accepted ✅` : `Your ${list.length} orders accepted ✅`;
          const text = `${shop} accepted ${list.length <= 1 ? what : `#${orderNums.join(', #')}`}. We will start packing it next.`;
          try {
            storeCustomerMessage({ customerNumber, key: `accepted:${ids.join(',')}`, kind: 'accepted', title, text, orderIds: ids });
          } catch (err) {
            console.warn('[messages] could not store accepted message:', (err as any)?.message || err);
          }
          sendCustomerDirectPush({ customerNumber, title, body: text, tag: `accepted-${orderNums.join('-') || ids.join('-')}`, url: '/' }).catch(() => undefined);
        }
      }

      // "Packing": the customer is told their order is being packed (message in the order box plus a notification)
      for (const po of packingEvents) {
        if (!po.customerNumber) continue;
        const title = `Your order #${Number(po.orderNumber) || ''} is being packed 📦`;
        const text = `${String(shared.settings?.shopName || 'The shop')} is packing your order now. It will be on its way soon.`;
        try { storeCustomerMessage({ customerNumber: String(po.customerNumber), key: `packing:${po.id}`, kind: 'accepted', title, text, orderIds: [String(po.id)] }); } catch (err) { console.warn('[messages] could not store packing message:', (err as any)?.message || err); }
        sendCustomerDirectPush({ customerNumber: String(po.customerNumber), title, body: 'Almost ready.', tag: `packing:${po.id}`, url: '/' }).catch(() => undefined);
      }
      // Real Web Push: dispatch push notifications for milestone transitions grouped by customer
      if (transitionEvents.length > 0) {
        const grouped = new Map<string, { customerNumber: string; transition: 'out_for_delivery' | 'completed'; wasAccepted: boolean; orders: any[] }>();
        for (const ev of transitionEvents) {
          const cNum = ev.order.customerNumber;
          if (!cNum) continue;
          const key = `${cNum}:${ev.transition}`;
          let g = grouped.get(key);
          if (!g) {
            g = { customerNumber: cNum, transition: ev.transition, wasAccepted: Boolean(ev.wasAccepted), orders: [] };
            grouped.set(key, g);
          }
          if (ev.wasAccepted) g.wasAccepted = true;
          g.orders.push(ev.order);
        }

        for (const item of grouped.values()) {
          const cust = lookupCustomerByNumber(item.customerNumber);
          const isStepDispatch = item.transition === 'out_for_delivery' && item.wasAccepted;
          const txt = formatMilestoneMessage({ orders: item.orders, transition: item.transition, customer: cust, shopName: shared.settings?.shopName });
          const orderNums = item.orders.map((o: any) => Number(o.orderNumber) || 0).filter((n: number) => n > 0).sort((a: number, b: number) => a - b);
          const num = orderNums[0] || item.orders[0]?.orderNumber || 1;
          const rider = item.orders.find((o: any) => o.assignedRider && String(o.assignedRider).trim())?.assignedRider?.trim();
          const msgTitle = isStepDispatch
            ? (item.orders.length <= 1 ? `Your order #${num} is on the way 🚚` : `Your ${item.orders.length} orders are on the way 🚚`)
            : txt.title;
          const msgBody = isStepDispatch && rider
            ? `Delivery driver: ${rider} · ${txt.body.replace(` · Delivery: ${rider}`, '')}`
            : txt.body;
          try {
            storeCustomerMessage({
              customerNumber: item.customerNumber,
              key: `${item.transition}:${item.orders.map((o: any) => o.id).sort().join(',')}`,
              kind: item.transition === 'completed' ? 'delivered' : 'accepted',
              title: msgTitle, text: msgBody, orderIds: item.orders.map((o: any) => o.id)
            });
          } catch (err) { console.warn('[messages] could not store message:', (err as any)?.message || err); }
          // after delivery, ask the customer to rate what they got (only products still in the shop that they have not rated yet; once per delivery)
          if (item.transition === 'completed') {
            try {
              const ids: string[] = [];
              for (const o of item.orders) for (const it of Array.isArray(o.items) ? o.items : []) {
                const pid = String(it?.productId || '');
                if (pid && !ids.includes(pid) && productExists(pid) && !(shared.feedback || []).some((f: any) => f.customerNumber === item.customerNumber && f.productId === pid)) ids.push(pid);
              }
              if (ids.length) {
                const t = rateText(shared.settings?.shopName, ids.map(productNameOf));
                storeCustomerMessage({ customerNumber: item.customerNumber, key: `rate:${item.orders.map((o: any) => o.id).sort().join(',')}`, kind: 'rate', title: t.title, text: t.text, orderIds: item.orders.map((o: any) => o.id), productIds: ids });
              }
            } catch (err) { console.warn('[messages] could not store rating request:', (err as any)?.message || err); }
          }
          if (isStepDispatch) {
            sendCustomerDirectPush({
              customerNumber: item.customerNumber,
              title: msgTitle,
              body: msgBody,
              tag: txt.tag,
              url: '/'
            }).catch((err) => {
              console.warn('[push] order transition push error:', err?.message || err);
            });
          } else {
            sendOrderTransitionPush({
              orders: item.orders,
              transition: item.transition,
              customer: cust,
              shopName: shared.settings?.shopName
            }).catch((err) => {
              console.warn('[push] order transition push error:', err?.message || err);
            });
          }
        }
      }
    }
    // a delivered order's sale is saved to the sales record at once, so Total Sales stays right when the manager's list drops it after 24 hours
    let saleSaved = false;
    let catMap: Map<string, string> | null = null;
    const fastCategoryOf = (pid: string): string => {
      if (!catMap) {
        catMap = new Map<string, string>();
        for (const g of shared.groups || []) {
          const cat = String((g as any)?.category || '');
          for (const it of (g as any)?.items || []) {
            if (it?.id) catMap.set(String(it.id), cat);
          }
        }
      }
      return catMap.get(pid) || categoryOfProduct(pid);
    };
    for (const o of shared.orders) if (o.status === 'completed' && addSale(shared.salesLedger, o, fastCategoryOf, shared.settings?.salesResetAt)) saleSaved = true;
    if (dropReturnedSales(shared.salesLedger, shared.orders)) saleSaved = true;
    if (saleSaved) {
      persistShared();
      if (isSupabaseConfigured()) {
        enqueueSupabaseWrite('sales_ledger_and_purge', () => syncSalesLedgerAndPurgeOrdersInSupabase(shared.salesLedger, [], shared.ov), { label: 'salesLedgerOnComplete' });
      }
    }
    if (!changed && forbiddenAttempts > 0 && syncedOrders.length === 0) {
      return res.status(403).json({
        ok: false,
        error: refused[0]?.message || 'Forbidden order action.',
        ov: shared.ov,
        refused
      });
    }
    return res.json({
      ok: true,
      ov: shared.ov,
      ...(catalogRefreshed ? { catalogRefreshed: true } : {}),
      ...(refused.length ? { refused } : {}),
      ...(syncedOrders.length ? { syncedOrders } : {})
    });
  };
  // A customer is told "order placed", and a manager "accepted / delivered", only after the change is in the cloud copy (at most ORDER_CLOUD_WAIT_SECONDS, default 4; 0 = off).
  // When Supabase PostgreSQL is configured, order creates/edits/staff updates already commit transactionally via RPCs before responding, so the redundant mirror hold is skipped automatically.
  const orderCloudHold = createOrderCloudHold({
    getOrders: () => shared.orders as any[],
    getVersion: () => Number(shared.ov) || 0, // any order change (accepted, delivered, cancelled) is held the same way
    isAlreadyDurable: isSupabaseConfigured,
    pushNow: pushToCloudAndWait,
    waitMs: (process.env.ORDER_CLOUD_WAIT_SECONDS !== undefined ? Math.max(0, Number(process.env.ORDER_CLOUD_WAIT_SECONDS) || 0) : 4) * 1000,
    log: (m: string) => console.warn(m)
  });
  app.post('/api/orders', orderCloudHold, postOrdersHandler);
  return { repriceOpenOrders, postOrdersHandler, putSettingsHandler };
}
