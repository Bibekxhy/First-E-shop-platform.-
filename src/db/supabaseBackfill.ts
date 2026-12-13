// Stage 2: Idempotent JSON & Media Backfill Engine into Supabase PostgreSQL + Supabase Storage.
// Strictly READ-ONLY against local JSON/media files; writes only to Supabase and a non-secret report file.
// Uses @supabase/supabase-js ONLY (no Drizzle, no DATABASE_URL, never prints or logs secret values).

import { SHOP } from '../shopConfig.ts';
import { encryptSecretAtRest } from '../auth/credentialStore.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { mergeCritical, readJsonDurable } from '../storage/durableStore.ts';
import { healCorruptedOrderItems } from '../ops/guardian.ts';
import { sniffPhoto, MIME_OF } from '../server/profilePhotos.ts';
import {
  applySupabaseSqlViaManagementApi,
  autoResolveSupabaseFromAccessToken,
  checkSupabaseReadiness,
  clearSupabaseSchemaPending,
  ensureSupabaseBuckets,
  getSupabaseAdmin,
  getSupabaseConfigStatus,
  isSupabaseAccessTokenInvalid,
  isSupabaseAuthError,
  markSupabaseAuthInvalid,
  markSupabaseSchemaPending,
  probeTableCount,
  type SupabaseAutoConnectResult,
  type SupabaseReadinessReport
} from './supabaseAdmin.ts';
import { cancelPendingSupabaseWritesOnAuthFailure } from './supabaseWriteQueue.ts';

const DEMO_ORDER_ID = /^ord-100[1-7]$/;
const IMG_FILE_RE = /^[a-f0-9]{40}\.(jpg|png|webp|gif)$/i;
const IMG_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif'
};

const sha1 = (s: string) => crypto.createHash('sha1').update(s).digest('hex');

const toIso = (v: unknown, fallback = new Date().toISOString()): string => {
  if (!v) return fallback;
  const ts = typeof v === 'number' ? v : Date.parse(String(v));
  return Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString() : fallback;
};

const normPhone = (v: unknown): string => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-10) : '';
};

const normEmail = (v: unknown): string => {
  const e = String(v ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : '';
};

const cleanInt = (v: unknown, def = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : def;
};

const sanitizeErr = (err: unknown): string => {
  const msg = String((err as any)?.message || err || 'Unknown error');
  return msg
    .replace(/https?:\/\/[^\s/$.?#].[^\s]*/gi, '[redacted-url]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-token]')
    .slice(0, 220);
};

function readJsonSafe(file: string): any | null {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function readJsonlSafe(file: string): any[] {
  try {
    if (!fs.existsSync(file)) return [];
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim().length > 0);
    const out: any[] = [];
    for (const line of lines) {
      try {
        out.push(JSON.parse(line));
      } catch {
        /* skip malformed line */
      }
    }
    return out;
  } catch {
    return [];
  }
}

function loadSourceSnapshot(dataDir: string) {
  const storeRes = readJsonDurable<any>(path.join(dataDir, 'store.json'));
  const critRes = readJsonDurable<any>(path.join(dataDir, 'customers_orders.json'), (d) => d && Array.isArray(d.customers));
  const store: any = storeRes.data ? { ...storeRes.data } : {};

  const merged = mergeCritical(
    Array.isArray(store.customers) ? store.customers : [],
    Array.isArray(store.orders) ? store.orders : [],
    Boolean(storeRes.data),
    critRes.data
  );
  store.customers = merged.customers || [];
  store.orders = (merged.orders || []).filter((o: any) => o?.id && !DEMO_ORDER_ID.test(String(o.id)));
  healCorruptedOrderItems(store.orders);

  // Merge critical blacklist/promos if missing in main store
  if (!Array.isArray(store.blacklistedPhones)) store.blacklistedPhones = [];
  if (!Array.isArray(store.blacklistedEmails)) store.blacklistedEmails = [];
  if (!Array.isArray(store.promos)) store.promos = [];
  if (Array.isArray(critRes.data?.blacklistedPhones)) {
    const have = new Set(store.blacklistedPhones.map((e: any) => normPhone(e?.phone)).filter(Boolean));
    for (const entry of critRes.data.blacklistedPhones) {
      const k = normPhone(entry?.phone);
      if (k && !have.has(k)) {
        store.blacklistedPhones.push(entry);
        have.add(k);
      }
    }
  }
  if (Array.isArray(critRes.data?.blacklistedEmails)) {
    const have = new Set(store.blacklistedEmails.map((e: any) => normEmail(e?.email)).filter(Boolean));
    for (const entry of critRes.data.blacklistedEmails) {
      const k = normEmail(entry?.email);
      if (k && !have.has(k)) {
        store.blacklistedEmails.push({ ...entry, email: k });
        have.add(k);
      }
    }
  }
  if (Array.isArray(critRes.data?.promos)) {
    const have = new Set(store.promos.map((p: any) => String(p?.id || '')));
    for (const p of critRes.data.promos) {
      if (p?.id && !have.has(String(p.id))) {
        store.promos.push(p);
        have.add(String(p.id));
      }
    }
  }

  const credsRes = readJsonDurable<any>(path.join(dataDir, 'credentials.json'));
  const pushRes = readJsonDurable<any>(path.join(dataDir, 'push.json'));
  const vapidRes = readJsonDurable<any>(path.join(dataDir, 'vapid.json'));

  const sessions = readJsonSafe(path.join(dataDir, 'sessions.json')) || [];
  const replacedSessions = readJsonSafe(path.join(dataDir, 'replaced_sessions.json')) || [];
  const blacklistedSessions = readJsonSafe(path.join(dataDir, 'blacklisted_sessions.json')) || [];
  const volatileState = readJsonSafe(path.join(dataDir, 'volatile_state.json')) || {};
  const knownDevices = readJsonSafe(path.join(dataDir, 'known_devices.json')) || {};
  const driverKeys = readJsonSafe(path.join(dataDir, 'driver_keys.json')) || [];
  const integrationTokens = readJsonSafe(path.join(dataDir, 'integration_tokens.json')) || [];
  const trashItems = readJsonSafe(path.join(dataDir, 'trash.json')) || [];
  const chatReplies = readJsonSafe(path.join(dataDir, 'chat_replies.json')) || {};

  const opsDir = path.join(dataDir, 'ops');
  const emailQueue = readJsonSafe(path.join(opsDir, 'email-queue.json')) || {};
  const boots = readJsonSafe(path.join(opsDir, 'boots.json')) || {};
  const storageGrowth = readJsonSafe(path.join(opsDir, 'storage-growth.json'));
  const errorLogs = readJsonlSafe(path.join(opsDir, 'errors.jsonl'));
  const recoveryHistory = readJsonlSafe(path.join(opsDir, 'recovery-history.jsonl'));

  return {
    store,
    creds: credsRes.data || null,
    push: pushRes.data || { subscriptions: {}, pushedMilestones: {} },
    vapid: vapidRes.data || null,
    sessions: Array.isArray(sessions) ? sessions : [],
    replacedSessions: Array.isArray(replacedSessions) ? replacedSessions : [],
    blacklistedSessions: Array.isArray(blacklistedSessions) ? blacklistedSessions : [],
    volatileParts: volatileState?.parts && typeof volatileState.parts === 'object' ? volatileState.parts : {},
    knownDevices: knownDevices && typeof knownDevices === 'object' ? knownDevices : {},
    driverKeys: Array.isArray(driverKeys) ? driverKeys : [],
    integrationTokens: Array.isArray(integrationTokens) ? integrationTokens : [],
    trashItems: Array.isArray(trashItems) ? trashItems : [],
    chatReplies: Array.isArray(chatReplies?.entries) ? chatReplies.entries : [],
    emailQueue,
    boots,
    storageGrowth,
    errorLogs,
    recoveryHistory
  };
}

function buildRowsFromSnapshot(dataDir: string, snap: ReturnType<typeof loadSourceSnapshot>) {
  const nowIso = new Date().toISOString();
  const s = snap.store || {};
  const settings = s.settings || {};

  // 1. store_settings
  const KNOWN_SETTINGS_KEYS = new Set([
    'shopName', 'shopNameColor', 'location', 'logoUrl', 'homeBannerUrl', 'curvedTitle', 'theme',
    'phone', 'whatsapp', 'email', 'emailBeforeRepair', 'tiktokFb', 'facebookUrl', 'instagramUrl', 'tiktokUrl',
    'deliveryFee', 'deliveryInfo', 'returnPolicy', 'privacyNotice', 'defaultDeliveryPhone', 'deliveryDriverPhones',
    'isOwnerConfigured', 'cardBgColor', 'cardOrderButtonColor', 'cardOrderButtonText', 'cardButtonTextColor',
    'cardPriceColor', 'cardTextColor', 'discountPercent', 'isDiscountActive', 'homeTheme', 'categorySale',
    'customCategories', 'removedCategoryIds', 'removeAnimation', 'removedAnimations', 'disabledAnimationClasses',
    'categoryTree',
    // credentials stored in staff_credentials
    'ownerId', 'ownerPassword', 'ownerPasswordHash', 'serviceId', 'servicePasskey', 'servicePasskeyHash',
    'recoveryEmail', 'recoveryPhone'
  ]);
  const extraSettings: Record<string, any> = {};
  for (const [k, v] of Object.entries(settings)) {
    if (!KNOWN_SETTINGS_KEYS.has(k)) extraSettings[k] = v;
  }

  const storeSettingsRows = [{
    id: 1,
    gv: cleanInt(s.gv, 0),
    sv: cleanInt(s.sv, 0),
    ov: cleanInt(s.ov, 0),
    mv: cleanInt(s.mv, 0),
    cv: cleanInt(s.cv, 0),
    pv: cleanInt(s.pv, 0),
    shop_name: String(settings.shopName || SHOP.appName),
    shop_name_color: String(settings.shopNameColor || '#0F172A'),
    location: String(settings.location || 'Kathmandu, Nepal'),
    logo_url: settings.logoUrl || null,
    home_banner_url: settings.homeBannerUrl || null,
    curved_title: Boolean(settings.curvedTitle),
    theme: settings.theme === 'dark' ? 'dark' : 'light',
    phone: String(settings.phone || ''),
    whatsapp: String(settings.whatsapp || ''),
    email: String(settings.email || ''),
    email_before_repair: settings.emailBeforeRepair || null,
    tiktok_fb: String(settings.tiktokFb || ''),
    facebook_url: settings.facebookUrl || null,
    instagram_url: settings.instagramUrl || null,
    tiktok_url: settings.tiktokUrl || null,
    delivery_fee: Math.max(0, Math.min(10000, cleanInt(settings.deliveryFee, 100))),
    delivery_info: settings.deliveryInfo || null,
    return_policy: settings.returnPolicy || null,
    privacy_notice: settings.privacyNotice || null,
    default_delivery_phone: settings.defaultDeliveryPhone || null,
    delivery_driver_phones: Array.isArray(settings.deliveryDriverPhones) ? settings.deliveryDriverPhones.map(String) : [],
    is_owner_configured: Boolean(settings.isOwnerConfigured),
    card_bg_color: settings.cardBgColor || null,
    card_order_button_color: settings.cardOrderButtonColor || null,
    card_order_button_text: settings.cardOrderButtonText || null,
    card_button_text_color: settings.cardButtonTextColor || null,
    card_price_color: settings.cardPriceColor || null,
    card_text_color: settings.cardTextColor || null,
    discount_percent: Number(settings.discountPercent) || 0,
    is_discount_active: Boolean(settings.isDiscountActive),
    home_theme: settings.homeTheme || null,
    category_sale: settings.categorySale || null,
    custom_categories: Array.isArray(settings.customCategories) ? settings.customCategories : [],
    removed_category_ids: Array.isArray(settings.removedCategoryIds) ? settings.removedCategoryIds.map(String) : [],
    remove_animation: Boolean(settings.removeAnimation),
    removed_animations: settings.removedAnimations && typeof settings.removedAnimations === 'object' ? settings.removedAnimations : {},
    disabled_animation_classes: settings.disabledAnimationClasses && typeof settings.disabledAnimationClasses === 'object' ? settings.disabledAnimationClasses : {},
    category_tree: Array.isArray(settings.categoryTree) ? settings.categoryTree : [],
    extra: extraSettings,
    updated_at: nowIso
  }];

  // 2. staff_credentials
  const c = snap.creds || {};
  const staffCredRows = [{
    id: 1,
    owner_id: String(c.ownerId || settings.ownerId || 'owner'),
    owner_password_hash: String(c.ownerPasswordHash || settings.ownerPasswordHash || ''),
    service_id: String(c.serviceId || settings.serviceId || 'manager'),
    service_passkey_hash: String(c.servicePasskeyHash || settings.servicePasskeyHash || ''),
    recovery_email: String(c.recoveryEmail || settings.recoveryEmail || ''),
    recovery_phone: String(c.recoveryPhone || settings.recoveryPhone || ''),
    mail_user: String(c.mailUser || ''),
    mail_app_password: c.mailAppPassword ? encryptSecretAtRest(String(c.mailAppPassword)) : '',
    env_fp: c.envFp && typeof c.envFp === 'object' ? c.envFp : {},
    is_owner_configured: Boolean(c.isOwnerConfigured ?? settings.isOwnerConfigured),
    updated_at: toIso(c.updatedAt, nowIso)
  }];

  // 3. role_permissions
  const rolePermissionsRows = [
    { role: 'owner', permissions: { catalog: true, settings: true, orders: true, staff: true, ops: true, analytics: true }, updated_at: nowIso },
    { role: 'service', permissions: { catalog: false, settings: false, orders: true, drivers: true, stock: true, directChat: true }, updated_at: nowIso },
    { role: 'customer', permissions: { browse: true, order: true, favourites: true, reviews: true, directChat: true }, updated_at: nowIso },
    { role: 'driver', permissions: { deliveryAssigned: true, tracking: true, proof: true }, updated_at: nowIso }
  ];

  // 4. categories & subcategories
  const categoryRows: any[] = [];
  const subcategoryRows: any[] = [];
  const seenCats = new Set<string>();
  const removedCats = new Set<string>(Array.isArray(settings.removedCategoryIds) ? settings.removedCategoryIds.map(String) : []);
  const customCatSet = new Set<string>((Array.isArray(settings.customCategories) ? settings.customCategories : []).map((t: any) => String(t?.id || '')));

  if (Array.isArray(settings.categoryTree)) {
    settings.categoryTree.forEach((cat: any, idx: number) => {
      const id = String(cat?.id || '').trim();
      if (!id || seenCats.has(id)) return;
      seenCats.add(id);
      categoryRows.push({
        id,
        sort_order: idx,
        male_label: String(cat.maleLabel || cat.label || id),
        female_label: String(cat.femaleLabel || cat.label || id),
        male_icon: String(cat.maleIcon || cat.icon || ''),
        female_icon: String(cat.femaleIcon || cat.icon || ''),
        is_custom: Boolean(cat.isCustom || customCatSet.has(id)),
        hidden: Boolean(cat.hidden),
        removed: Boolean(cat.removed || removedCats.has(id)),
        raw_meta: cat,
        updated_at: nowIso
      });
      if (Array.isArray(cat.subcategories)) {
        const seenSubs = new Set<string>();
        cat.subcategories.forEach((sub: any, sIdx: number) => {
          const sid = String(sub?.id || '').trim();
          if (!sid || seenSubs.has(sid)) return;
          seenSubs.add(sid);
          subcategoryRows.push({
            id: `${id}::${sid}`,
            category_id: id,
            sort_order: sIdx,
            male_label: String(sub.maleLabel || sub.label || sid),
            female_label: String(sub.femaleLabel || sub.label || sid),
            icon: String(sub.icon || ''),
            hidden: Boolean(sub.hidden),
            raw_meta: sub
          });
        });
      }
    });
  }
  if (Array.isArray(settings.customCategories)) {
    settings.customCategories.forEach((tile: any, idx: number) => {
      const id = String(tile?.id || '').trim();
      if (!id || seenCats.has(id)) return;
      seenCats.add(id);
      categoryRows.push({
        id,
        sort_order: categoryRows.length + idx,
        male_label: String(tile.maleLabel || id),
        female_label: String(tile.femaleLabel || id),
        male_icon: String(tile.maleIcon || ''),
        female_icon: String(tile.femaleIcon || ''),
        is_custom: true,
        hidden: false,
        removed: removedCats.has(id),
        raw_meta: tile,
        updated_at: nowIso
      });
    });
  }

  // 5. product_groups, products, product_images, product_sizes, product_combo_parts
  const groupRows: any[] = [];
  const productRows: any[] = [];
  const imageRows: any[] = [];
  const sizeRows: any[] = [];
  const comboPartRows: any[] = [];

  const groups: any[] = Array.isArray(s.groups) ? s.groups : [];
  groups.forEach((g: any, gIdx: number) => {
    if (!g?.id) return;
    const gGender = g.gender === 'men' || g.gender === 'women' ? g.gender : 'unisex';
    groupRows.push({
      id: String(g.id),
      name: String(g.name || 'Group'),
      category: String(g.category || 'men'),
      subcategory: g.subcategory ? String(g.subcategory) : null,
      gender: gGender,
      default_price: Math.max(0, cleanInt(g.defaultPrice, 0)),
      sort_order: gIdx,
      created_at: nowIso,
      updated_at: nowIso
    });

    const items: any[] = Array.isArray(g.items) ? g.items : [];
    items.forEach((it: any, pIdx: number) => {
      if (!it?.id) return;
      const pid = String(it.id);
      const pGender = it.gender === 'men' || it.gender === 'women' ? it.gender : gGender;
      productRows.push({
        id: pid,
        group_id: String(g.id),
        name: String(it.name || g.name || 'Product'),
        price: Math.max(0, cleanInt(it.price, cleanInt(g.defaultPrice, 0))),
        image_url: String(it.imageUrl || ''),
        category: String(it.category || g.category || 'men'),
        subcategory: it.subcategory ? String(it.subcategory) : (g.subcategory ? String(g.subcategory) : null),
        gender: pGender,
        needs_gender_review: Boolean(it.needsGenderReview),
        description: it.description ? String(it.description) : null,
        size_chart: it.sizeChart ? String(it.sizeChart) : null,
        token: it.token ? String(it.token) : null,
        code: it.code ? String(it.code) : null,
        slug: it.slug ? String(it.slug) : null,
        slug_source_name: it.slugSourceName ? String(it.slugSourceName) : null,
        slug_history: Array.isArray(it.slugHistory) ? it.slugHistory.map(String) : [],
        oos_count: Math.max(0, cleanInt(it.oosCount, 0)),
        is_out_of_stock: Boolean(it.isOutOfStock),
        stock_qty: typeof it.stockQty === 'number' ? Math.max(0, cleanInt(it.stockQty, 0)) : null,
        sides: Boolean(it.sides),
        sort_order: pIdx,
        created_at: toIso(it.createdAt, nowIso),
        updated_at: nowIso
      });

      const addImageRow = (kind: 'front' | 'back' | 'extra_angle', slotIndex: number, angleIndex: number, rawUrl: unknown) => {
        const u = String(rawUrl || '').trim();
        if (!u) return;
        const m = /\/api\/img\/([a-f0-9]{40}\.(?:jpg|png|webp|gif))$/i.exec(u);
        imageRows.push({
          id: `pi_${sha1(`${pid}|${kind}|${slotIndex}|${angleIndex}`).slice(0, 24)}`,
          product_id: pid,
          slot_index: slotIndex,
          kind,
          angle_index: angleIndex,
          url: u,
          storage_bucket: m ? 'product-images' : null,
          storage_path: m ? m[1] : null,
          sha1_hex: m ? m[1].split('.')[0] : null,
          width: m ? 1000 : null,
          height: m ? 1000 : null,
          created_at: toIso(it.createdAt, nowIso)
        });
      };

      const fronts: string[] = Array.isArray(it.images) && it.images.length ? it.images : (it.imageUrl ? [it.imageUrl] : []);
      fronts.forEach((u, idx) => addImageRow('front', idx, 0, u));

      if (Array.isArray(it.backImages)) {
        it.backImages.forEach((u: unknown, idx: number) => addImageRow('back', idx, 0, u));
      }
      if (Array.isArray(it.extraAngles)) {
        it.extraAngles.forEach((angles: unknown, slotIdx: number) => {
          if (!Array.isArray(angles)) return;
          angles.forEach((u: unknown, aIdx: number) => addImageRow('extra_angle', slotIdx, aIdx, u));
        });
      }

      if (Array.isArray(it.availableSizes)) {
        const seenSizes = new Set<string>();
        it.availableSizes.forEach((sz: unknown, sIdx: number) => {
          const label = String(sz || '').trim();
          if (!label || seenSizes.has(label)) return;
          seenSizes.add(label);
          sizeRows.push({
            id: `ps_${sha1(`${pid}|${label}`).slice(0, 24)}`,
            product_id: pid,
            size_label: label,
            sort_order: sIdx,
            is_available: true,
            stock_qty: null
          });
        });
      }

      if (Array.isArray(it.comboParts)) {
        const seenParts = new Set<string>();
        it.comboParts.forEach((cp: any, cpIdx: number) => {
          const cpId = String(cp?.id || `part-${cpIdx}`);
          if (seenParts.has(cpId)) return;
          seenParts.add(cpId);
          comboPartRows.push({
            id: cpId,
            product_id: pid,
            name: cp?.name ? String(cp.name) : null,
            price: Math.max(0, cleanInt(cp?.price, 0)),
            image_url: String(cp?.imageUrl || ''),
            sort_order: cpIdx
          });
        });
      }
    });
  });

  // 6. sales_campaigns
  const campaignRows: any[] = [];
  if (settings.isDiscountActive || Number(settings.discountPercent) > 0) {
    campaignRows.push({
      id: 'store_discount_default',
      kind: 'store_discount',
      active: Boolean(settings.isDiscountActive),
      all_categories: true,
      category_ids: [],
      sale_price: 0,
      discount_percent: Number(settings.discountPercent) || 0,
      timer_value: null,
      timer_unit: null,
      ends_at: null,
      theme_id: null,
      updated_at: nowIso
    });
  }
  if (settings.categorySale && typeof settings.categorySale === 'object') {
    const cs = settings.categorySale;
    campaignRows.push({
      id: 'category_sale_default',
      kind: 'category_sale',
      active: Boolean(cs.active),
      all_categories: Boolean(cs.allCategories),
      category_ids: Array.isArray(cs.categoryIds) ? cs.categoryIds.map(String) : [],
      sale_price: Math.max(0, cleanInt(cs.salePrice, 0)),
      discount_percent: Number(cs.discountPercent) || 0,
      timer_value: cs.timerValue ? cleanInt(cs.timerValue, 0) : null,
      timer_unit: cs.timerUnit || null,
      ends_at: typeof cs.endsAt === 'number' && Number.isFinite(cs.endsAt) ? Math.round(cs.endsAt) : null,
      theme_id: cs.themeId || null,
      updated_at: nowIso
    });
  }

  // 7. promo_codes & promo_redemptions
  const promoRows: any[] = [];
  const redemptionRows: any[] = [];
  for (const p of Array.isArray(s.promos) ? s.promos : []) {
    if (!p?.id || !p?.code) continue;
    promoRows.push({
      id: String(p.id),
      code: String(p.code).trim().toUpperCase(),
      description: p.description ? String(p.description) : null,
      type: p.type === 'fixed' || p.type === 'free_delivery' ? p.type : 'percent',
      value: Number(p.value) || 0,
      min_order_amount: p.minOrderAmount != null ? cleanInt(p.minOrderAmount, 0) : null,
      max_discount_amount: p.maxDiscountAmount != null ? cleanInt(p.maxDiscountAmount, 0) : null,
      allow_with_sale: Boolean(p.allowWithSale),
      one_per_customer: p.onePerCustomer !== false,
      max_uses: p.maxUses != null ? cleanInt(p.maxUses, 1) : null,
      used_count: Math.max(0, cleanInt(p.usedCount, 0)),
      duration_value: p.durationValue != null ? cleanInt(p.durationValue, 0) : null,
      duration_unit: p.durationUnit || null,
      expires_at: p.expiresAt ? toIso(p.expiresAt) : null,
      active: p.active !== false,
      show_in_assistant: p.showInAssistant !== false,
      created_at: toIso(p.createdAt, nowIso),
      updated_at: toIso(p.updatedAt, nowIso)
    });
    for (const r of Array.isArray(p.redemptions) ? p.redemptions : []) {
      if (!r?.customerNumber || !r?.orderId) continue;
      redemptionRows.push({
        id: `pr_${sha1(`${p.id}|${r.orderId}|${r.customerNumber}`).slice(0, 24)}`,
        promo_id: String(p.id),
        promo_code: String(p.code).trim().toUpperCase(),
        customer_number: String(r.customerNumber),
        account_keys: Array.isArray(r.accountKeys) ? r.accountKeys.map(String) : [],
        order_id: String(r.orderId),
        order_number: r.orderNumber ? cleanInt(r.orderNumber) : null,
        discount_amount: Math.max(0, cleanInt(r.discountAmount, 0)),
        free_delivery: Boolean(r.freeDelivery),
        released: false,
        released_at: null,
        redeemed_at: toIso(r.redeemedAt, nowIso)
      });
    }
  }

  // 8. customers & blacklisted_identities
  const profilePhotosDir = path.join(dataDir, 'profile_photos');
  const customerRows: any[] = [];
  const blacklistRows: any[] = [];
  const seenBlacklist = new Set<string>();

  for (const cust of Array.isArray(s.customers) ? s.customers : []) {
    const cNum = String(cust?.customerNumber || '').trim();
    if (!cNum) continue;
    let photoVer = 0;
    let photoPath: string | null = null;
    try {
      const metaFile = path.join(profilePhotosDir, `${cNum}.json`);
      const binFile = path.join(profilePhotosDir, `${cNum}.bin`);
      if (fs.existsSync(binFile) && fs.existsSync(metaFile)) {
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        photoVer = cleanInt(meta?.v, 1);
        photoPath = `${cNum}.bin`;
      }
    } catch {
      /* optional */
    }
    const pNorm = normPhone(cust.phone);
    const eNorm = normEmail(cust.email);
    customerRows.push({
      customer_number: cNum,
      username: cust.username ? String(cust.username).trim() : null,
      name: String(cust.name || 'Customer'),
      phone: String(cust.phone || ''),
      phone_norm: pNorm || null,
      email: eNorm || null,
      email_verified: Boolean(cust.emailVerified),
      pass_hash: cust.passHash ? String(cust.passHash) : null,
      login_pin_hash: cust.loginPinHash ? String(cust.loginPinHash) : null,
      district: String(cust.district || ''),
      municipality: String(cust.municipality || ''),
      ward_no: String(cust.wardNo || ''),
      place: cust.place ? String(cust.place) : null,
      pin: cust.pin || null,
      blacklisted: Boolean(cust.blacklisted),
      blacklist_reason: cust.blacklistReason ? String(cust.blacklistReason) : null,
      profile_photo_version: photoVer,
      profile_photo_path: photoPath,
      created_at: toIso(cust.createdAt, nowIso),
      updated_at: toIso(cust.updatedAt, toIso(cust.createdAt, nowIso))
    });
    if (cust.blacklisted && !seenBlacklist.has(`customer|${cNum}`)) {
      seenBlacklist.add(`customer|${cNum}`);
      blacklistRows.push({
        id: `bl_${sha1(`customer|${cNum}`).slice(0, 24)}`,
        kind: 'customer',
        normalized_value: cNum,
        raw_value: cNum,
        customer_number: cNum,
        name: String(cust.name || ''),
        reason: cust.blacklistReason ? String(cust.blacklistReason) : null,
        blacklisted_at: nowIso
      });
    }
  }

  for (const bp of Array.isArray(s.blacklistedPhones) ? s.blacklistedPhones : []) {
    const k = normPhone(bp?.phone);
    if (!k || seenBlacklist.has(`phone|${k}`)) continue;
    seenBlacklist.add(`phone|${k}`);
    blacklistRows.push({
      id: `bl_${sha1(`phone|${k}`).slice(0, 24)}`,
      kind: 'phone',
      normalized_value: k,
      raw_value: String(bp.phone || k),
      customer_number: bp.customerNumber ? String(bp.customerNumber) : null,
      name: bp.name ? String(bp.name) : null,
      reason: bp.reason ? String(bp.reason) : null,
      blacklisted_at: toIso(bp.blacklistedAt, nowIso)
    });
  }
  for (const be of Array.isArray(s.blacklistedEmails) ? s.blacklistedEmails : []) {
    const k = normEmail(be?.email);
    if (!k || seenBlacklist.has(`email|${k}`)) continue;
    seenBlacklist.add(`email|${k}`);
    blacklistRows.push({
      id: `bl_${sha1(`email|${k}`).slice(0, 24)}`,
      kind: 'email',
      normalized_value: k,
      raw_value: String(be.email || k),
      customer_number: be.customerNumber ? String(be.customerNumber) : null,
      name: be.name ? String(be.name) : null,
      reason: be.reason ? String(be.reason) : null,
      blacklisted_at: toIso(be.blacklistedAt, nowIso)
    });
  }

  // 9. sessions & revoked_sessions & security state & known_devices & driver_keys & integration_tokens
  const nowMs = Date.now();
  const authSessionRows = snap.sessions
    .filter((ss: any) => ss?.token && ss?.role && Number(ss.expiresAt) > nowMs)
    .map((ss: any) => ({
      token: String(ss.token),
      role: ss.role === 'owner' || ss.role === 'service' ? ss.role : 'customer',
      user_id: String(ss.userId || ss.customerNumber || ss.role),
      username: ss.username ? String(ss.username) : null,
      customer_number: ss.customerNumber ? String(ss.customerNumber) : null,
      created_at: cleanInt(ss.createdAt, nowMs),
      expires_at: cleanInt(ss.expiresAt, nowMs + 86400000)
    }));

  const revokedSessionRows: any[] = [];
  const seenRevoked = new Set<string>();
  const ttlCutoff = nowMs - 7 * 24 * 3600 * 1000;
  for (const entry of snap.replacedSessions) {
    if (!Array.isArray(entry) || !entry[0]) continue;
    const tok = String(entry[0]);
    const at = Number(entry[1]) || 0;
    if (at < ttlCutoff || seenRevoked.has(tok)) continue;
    seenRevoked.add(tok);
    revokedSessionRows.push({
      token: tok,
      reason: 'replaced',
      blacklist_reason: null,
      revoked_at: Math.round(at),
      expires_at: Math.round(at + 7 * 24 * 3600 * 1000)
    });
  }
  for (const entry of snap.blacklistedSessions) {
    if (!Array.isArray(entry) || !entry[0]) continue;
    const tok = String(entry[0]);
    const info = entry[1] || {};
    const at = Number(info.at) || 0;
    if (at < ttlCutoff || seenRevoked.has(tok)) continue;
    seenRevoked.add(tok);
    revokedSessionRows.push({
      token: tok,
      reason: 'blacklisted',
      blacklist_reason: info.reason ? String(info.reason) : null,
      revoked_at: Math.round(at),
      expires_at: Math.round(at + 7 * 24 * 3600 * 1000)
    });
  }

  const volatileRows = Object.entries(snap.volatileParts).map(([ns, payload]) => ({
    namespace: ns,
    payload: payload ?? {},
    updated_at: nowIso
  }));

  const knownDeviceRows: any[] = [];
  for (const [rawRole, list] of Object.entries(snap.knownDevices)) {
    const dbRole = rawRole === 'owner' ? 'owner' : 'service';
    if (!Array.isArray(list)) continue;
    for (const d of list) {
      const fp = String(d?.key || d?.fingerprint || '').trim();
      if (!fp) continue;
      knownDeviceRows.push({
        id: `kd_${sha1(`${dbRole}|${fp}`).slice(0, 24)}`,
        role: dbRole,
        fingerprint: fp,
        ip: String(d.ip || ''),
        user_agent: String(d.label || d.userAgent || ''),
        device_id: String(d.deviceId || ''),
        first_seen_at: toIso(d.firstSeen, nowIso),
        last_seen_at: toIso(d.lastSeen, nowIso)
      });
    }
  }

  const driverKeyRows = snap.driverKeys
    .filter((d: any) => d?.id && d?.codeMac)
    .map((d: any) => ({
      id: String(d.id),
      name: String(d.name || 'Driver'),
      phone: String(d.phone || ''),
      districts: Array.isArray(d.districts) ? d.districts.map(String) : [],
      province: d.province ? String(d.province) : null,
      code_mac: String(d.codeMac),
      device_mac: d.deviceMac ? String(d.deviceMac) : null,
      device_name: d.deviceName ? String(d.deviceName) : null,
      created_by: String(d.createdBy || 'manager'),
      created_at: toIso(d.createdAt, nowIso),
      expires_at: d.expiresAt ? toIso(d.expiresAt) : null,
      revoked_at: d.revokedAt ? toIso(d.revokedAt) : null,
      first_login_at: d.firstLoginAt ? toIso(d.firstLoginAt) : null,
      last_seen_at: d.lastSeenAt ? toIso(d.lastSeenAt) : null
    }));

  const integrationTokenRows = snap.integrationTokens
    .filter((t: any) => t?.id && t?.keyHash)
    .map((t: any) => ({
      id: String(t.id),
      name: String(t.name || 'Integration key'),
      role: t.role === 'service' ? 'service' : 'owner',
      scope: String(t.scope || 'shop'),
      key_hash: String(t.keyHash),
      prefix: String(t.keyPrefix || t.prefix || ''),
      created_by: String(t.createdBy || 'owner'),
      created_at: toIso(t.createdAt, nowIso),
      expires_at: t.expiresAt ? toIso(t.expiresAt) : null,
      revoked_at: t.revokedAt ? toIso(t.revokedAt) : null,
      last_used_at: t.lastUsedAt ? toIso(t.lastUsedAt) : null,
      last_ip: t.lastIp ? String(t.lastIp) : null
    }));

  // 10. orders, order_items, order_status_history, sales_ledger
  const orderRows: any[] = [];
  const orderItemRows: any[] = [];
  const orderHistoryRows: any[] = [];
  let maxOrderNumber = 0;

  for (const o of Array.isArray(s.orders) ? s.orders : []) {
    if (!o?.id) continue;
    const oid = String(o.id);
    const oNum = Math.max(1, cleanInt(o.orderNumber, 1));
    if (oNum > maxOrderNumber) maxOrderNumber = oNum;
    const validStatuses = new Set(['pending', 'accepted', 'out_for_delivery', 'completed', 'cancelled', 'rejected', 'returned']);
    const status = validStatuses.has(String(o.status)) ? String(o.status) : 'pending';

    orderRows.push({
      id: oid,
      order_number: oNum,
      customer_number: String(o.customerNumber || ''),
      customer_name: String(o.customerName || ''),
      phone: String(o.phone || ''),
      district: String(o.district || ''),
      municipality: String(o.municipality || ''),
      ward_no: String(o.wardNo || ''),
      place: o.place ? String(o.place) : null,
      pin: o.pin || null,
      subtotal_price: o.subtotalPrice != null ? Math.max(0, cleanInt(o.subtotalPrice, 0)) : null,
      promo_code: o.promoCode ? String(o.promoCode) : null,
      promo_discount: Math.max(0, cleanInt(o.promoDiscount, 0)),
      promo_free_delivery: Boolean(o.promoFreeDelivery),
      promo_usage_released: Boolean(o.promoUsageReleased),
      total_price: Math.max(0, cleanInt(o.totalPrice, 0)),
      delivery_charge: Math.max(0, cleanInt(o.deliveryCharge, 0)),
      status,
      order_token: o.orderToken ? String(o.orderToken) : null,
      assigned_rider: o.assignedRider ? String(o.assignedRider) : null,
      assigned_driver_id: o.assignedDriverId || o.driverId ? String(o.assignedDriverId || o.driverId) : null,
      packing_at: o.packingAt ? toIso(o.packingAt) : null,
      accepted_at: o.acceptedAt ? toIso(o.acceptedAt) : null,
      dispatched_at: o.dispatchedAt ? toIso(o.dispatchedAt) : null,
      delivered_at: o.deliveredAt ? toIso(o.deliveredAt) : null,
      completed_at: o.completedAt ? toIso(o.completedAt) : (status === 'completed' ? toIso(o.deliveredAt || o.updatedAt || o.createdAt, nowIso) : null),
      cancelled_at: o.cancelledAt ? toIso(o.cancelledAt) : null,
      rejected_at: o.rejectedAt ? toIso(o.rejectedAt) : null,
      reject_reason: o.rejectReason ? String(o.rejectReason) : null,
      stock_hold: o.stockHold || null,
      returned_at: o.returnedAt ? toIso(o.returnedAt) : null,
      service_notes: Array.isArray(o.serviceNotes) ? o.serviceNotes.map(String) : [],
      payment: o.payment || null,
      tracking: o.tracking || null,
      proof: o.proof || null,
      created_at: toIso(o.createdAt, nowIso),
      updated_at: toIso(o.updatedAt || o.createdAt, nowIso)
    });

    const items = Array.isArray(o.items) ? o.items : [];
    items.forEach((it: any, idx: number) => {
      orderItemRows.push({
        id: `oi_${sha1(`${oid}|${idx}|${it?.productId || ''}`).slice(0, 24)}`,
        order_id: oid,
        line_index: idx,
        product_id: String(it?.productId || ''),
        name: String(it?.name || 'Product'),
        image_url: String(it?.imageUrl || ''),
        price: Math.max(0, cleanInt(it?.price, 0)),
        quantity: Math.max(1, cleanInt(it?.quantity, 1)),
        selected_size: it?.selectedSize ? String(it.selectedSize) : null,
        category: it?.category ? String(it.category) : null,
        combo_part_id: it?.comboPartId ? String(it.comboPartId) : null,
        combo_part_name: it?.comboPartName ? String(it.comboPartName) : null,
        token: it?.token ? String(it.token) : null,
        out_of_stock: Boolean(it?.outOfStock),
        out_of_stock_at: it?.outOfStockAt ? toIso(it.outOfStockAt) : null,
        restocked_at: it?.restockedAt ? toIso(it.restockedAt) : null
      });
    });

    orderHistoryRows.push({
      id: `osh_${sha1(`init|${oid}|${status}`).slice(0, 24)}`,
      order_id: oid,
      from_status: null,
      to_status: status,
      actor_role: 'migration',
      actor_id: 'stage2-backfill',
      note: 'Imported from store.json',
      metadata: { orderNumber: oNum },
      changed_at: toIso(o.updatedAt || o.createdAt, nowIso)
    });
  }

  const salesLedgerRows = (Array.isArray(s.salesLedger) ? s.salesLedger : [])
    .filter((l: any) => l?.id)
    .map((l: any) => ({
      id: String(l.id),
      amount: cleanInt(l.amount, 0),
      at: toIso(l.at, nowIso),
      items: Array.isArray(l.items) ? l.items : []
    }));

  // 11. Engagement: feedback, messages, push, direct chats, reports
  const seenFbKey = new Set<string>();
  const feedbackRows: any[] = [];
  for (const f of Array.isArray(s.feedback) ? s.feedback : []) {
    if (!f?.id || !f?.productId || !f?.customerNumber) continue;
    const key = `${f.customerNumber}|${f.productId}`;
    if (seenFbKey.has(key)) continue;
    seenFbKey.add(key);
    feedbackRows.push({
      id: String(f.id),
      product_id: String(f.productId),
      customer_number: String(f.customerNumber),
      name: String(f.name || 'Customer'),
      rating: Math.max(1, Math.min(5, cleanInt(f.rating, 5))),
      comment: String(f.comment || ''),
      verified: Boolean(f.verified),
      hidden: Boolean(f.hidden),
      created_at: toIso(f.createdAt, nowIso),
      updated_at: f.updatedAt ? toIso(f.updatedAt) : null
    });
  }

  const seenMsgKey = new Set<string>();
  const messageRows: any[] = [];
  for (const m of Array.isArray(s.messages) ? s.messages : []) {
    if (!m?.id || !m?.customerNumber || !m?.key) continue;
    const dedupe = `${m.customerNumber}|${m.key}`;
    if (seenMsgKey.has(dedupe)) continue;
    seenMsgKey.add(dedupe);
    messageRows.push({
      id: String(m.id),
      dedupe_key: String(m.key),
      customer_number: String(m.customerNumber),
      kind: ['accepted', 'delivered', 'out_of_stock', 'restocked', 'rate'].includes(String(m.kind)) ? String(m.kind) : 'accepted',
      title: String(m.title || ''),
      text: String(m.text || ''),
      order_ids: Array.isArray(m.orderIds) ? m.orderIds.map(String) : [],
      product_codes: Array.isArray(m.productCodes) ? m.productCodes.map(String) : [],
      product_ids: Array.isArray(m.productIds) ? m.productIds.map(String) : [],
      created_at: toIso(m.createdAt, nowIso),
      read_at: m.readAt ? toIso(m.readAt) : null
    });
  }

  const pushSubRows: any[] = [];
  const seenEndpoints = new Set<string>();
  for (const [cNum, arr] of Object.entries(snap.push?.subscriptions || {})) {
    if (!Array.isArray(arr)) continue;
    for (const sub of arr) {
      const ep = String(sub?.endpoint || '').trim();
      if (!ep || seenEndpoints.has(ep)) continue;
      seenEndpoints.add(ep);
      pushSubRows.push({
        id: `push_${sha1(ep).slice(0, 24)}`,
        customer_number: cNum,
        endpoint: ep,
        expiration_time: typeof sub.expirationTime === 'number' ? Math.round(sub.expirationTime) : null,
        p256dh: String(sub.keys?.p256dh || ''),
        auth: String(sub.keys?.auth || ''),
        user_agent: sub.userAgent ? String(sub.userAgent) : null,
        added_at: toIso(sub.addedAt, nowIso)
      });
    }
  }

  const pushMilestoneRows = Object.entries(snap.push?.pushedMilestones || {}).map(([oid, rec]: [string, any]) => ({
    order_id: oid,
    dispatched: Boolean(rec?.dispatched),
    completed: Boolean(rec?.completed),
    dispatched_at: rec?.dispatchedAt ? toIso(rec.dispatchedAt) : null,
    completed_at: rec?.completedAt ? toIso(rec.completedAt) : null
  }));

  const vapidRows = snap.vapid?.publicKey && snap.vapid?.privateKey
    ? [{ id: 1, public_key: String(snap.vapid.publicKey), private_key: String(snap.vapid.privateKey), updated_at: nowIso }]
    : [];

  const chatThreadRows: any[] = [];
  const chatMsgRows: any[] = [];
  const seenThreadKeys = new Set<string>();
  for (const t of Array.isArray(s.directChats) ? s.directChats : []) {
    const cNum = String(t?.customerNumber || '').trim();
    const channel = t?.channel === 'owner' ? 'owner' : 'manager';
    if (!cNum || seenThreadKeys.has(`${channel}|${cNum}`)) continue;
    seenThreadKeys.add(`${channel}|${cNum}`);
    const tid = `dct_${sha1(`${channel}|${cNum}`).slice(0, 24)}`;
    chatThreadRows.push({
      id: tid,
      channel,
      customer_number: cNum,
      customer_name: String(t.customerName || ''),
      customer_phone: String(t.customerPhone || ''),
      district: String(t.district || ''),
      order_numbers: Array.isArray(t.orderNumbers) ? t.orderNumbers.map((n: any) => cleanInt(n, 0)).filter((n: number) => n > 0) : [],
      last_message_at: toIso(t.lastMessageAt, nowIso),
      expires_at: toIso(t.expiresAt, nowIso),
      last_sender: t.lastSender === 'owner' || t.lastSender === 'manager' ? t.lastSender : 'customer',
      unread_for_customer: Math.max(0, cleanInt(t.unreadForCustomer, 0)),
      unread_for_manager: Math.max(0, cleanInt(t.unreadForManager, 0)),
      customer_last_read_at: t.customerLastReadAt ? toIso(t.customerLastReadAt) : null,
      staff_last_read_at: t.staffLastReadAt ? toIso(t.staffLastReadAt) : null
    });
    for (const msg of Array.isArray(t.messages) ? t.messages : []) {
      if (!msg?.id) continue;
      chatMsgRows.push({
        id: String(msg.id),
        thread_id: tid,
        sender_role: msg.senderRole === 'owner' || msg.senderRole === 'manager' ? msg.senderRole : 'customer',
        sender_label: String(msg.senderLabel || ''),
        text: String(msg.text || ''),
        order_number: msg.orderNumber != null ? cleanInt(msg.orderNumber) : null,
        created_at: toIso(msg.createdAt, nowIso),
        read_at: msg.readAt ? toIso(msg.readAt) : null
      });
    }
  }

  const reportRows = (Array.isArray(s.reports) ? s.reports : [])
    .filter((r: any) => r?.id)
    .map((r: any) => ({
      id: String(r.id),
      text: String(r.text || ''),
      by_customer_number: r.by ? String(r.by) : null,
      created_at: toIso(r.createdAt, nowIso)
    }));

  // 12. Ops, Trash, Email, Audit Logs, Chat Cache
  const trashRows = snap.trashItems
    .filter((t: any) => t?.id)
    .map((t: any) => ({
      id: String(t.id),
      kind: t.kind === 'product' || t.kind === 'group' ? t.kind : 'catalog',
      name: String(t.name || 'Item'),
      count: Math.max(1, cleanInt(t.count, 1)),
      deleted_at: toIso(t.deletedAt, nowIso),
      deleted_by: String(t.deletedBy || 'owner'),
      state: t.state === 'recovered' || t.state === 'purged' ? t.state : 'deleted',
      recovered_at: t.recoveredAt ? toIso(t.recoveredAt) : null,
      purged_at: t.purgedAt ? toIso(t.purgedAt) : null,
      payload: t.payload ?? null
    }));

  const auditSeen = new Set<string>();
  const auditRows: any[] = [];
  snap.recoveryHistory.forEach((h: any, idx: number) => {
    const id = `aud_${sha1(`${h?.t || ''}|${h?.action || ''}|${h?.detail || ''}|${idx}`).slice(0, 24)}`;
    if (auditSeen.has(id)) return;
    auditSeen.add(id);
    auditRows.push({
      id,
      action: String(h?.action || 'event'),
      detail: String(h?.detail || ''),
      actor: String(h?.by || 'system'),
      at: toIso(h?.t, nowIso)
    });
  });

  const emailJobs = Array.isArray(snap.emailQueue?.jobs) ? snap.emailQueue.jobs : [];
  const emailQueueRows = emailJobs
    .filter((j: any) => j?.id)
    .map((j: any) => ({
      id: String(j.id),
      kind: String(j.kind || 'general'),
      dedupe_key: j.key ? String(j.key) : null,
      to_addr: String(j.to || ''),
      subject: String(j.subject || ''),
      body_text: String(j.text || ''),
      body_html: j.html ? String(j.html) : null,
      purpose: j.purpose ? String(j.purpose) : null,
      status: j.status === 'sent' || j.status === 'failed' ? j.status : 'pending',
      attempts: Math.max(0, cleanInt(j.attempts, 0)),
      next_try_at: j.nextTryAt ? toIso(j.nextTryAt) : null,
      last_error: j.lastError ? String(j.lastError) : null,
      created_at: toIso(j.createdAt, nowIso),
      sent_at: j.sentAt ? toIso(j.sentAt) : null
    }));

  const emailBounced = Array.isArray(snap.emailQueue?.bounced) ? snap.emailQueue.bounced : [];
  const emailBounceRows = emailBounced.map((b: any, idx: number) => ({
    id: `eb_${sha1(`${b?.to || ''}|${b?.at || ''}|${idx}`).slice(0, 24)}`,
    to_addr: String(b?.to || b?.addr || ''),
    reason: String(b?.reason || b?.error || ''),
    at: toIso(b?.at, nowIso)
  }));

  const emailTraces = Array.isArray(snap.emailQueue?.traces) ? snap.emailQueue.traces : [];
  const emailTraceRows = emailTraces.map((tr: any, idx: number) => ({
    id: `et_${sha1(`${tr?.at || ''}|${tr?.purpose || ''}|${tr?.to || ''}|${idx}`).slice(0, 24)}`,
    purpose: String(tr?.purpose || ''),
    to_addr: String(tr?.to || ''),
    ok: Boolean(tr?.ok),
    error: tr?.error ? String(tr.error) : null,
    source: tr?.source ? String(tr.source) : null,
    at: toIso(tr?.at, nowIso)
  }));

  const opsErrorRows = snap.errorLogs
    .filter((e: any) => e?.id)
    .map((e: any) => ({
      id: String(e.id),
      source: String(e.source || 'server'),
      message: String(e.message || ''),
      context: e.where ? String(e.where) : null,
      count: Math.max(1, cleanInt(e.count, 1)),
      first_at: toIso(e.at, nowIso),
      last_at: toIso(e.lastAt || e.at, nowIso)
    }));

  const bootList = Array.isArray(snap.boots?.boots) ? snap.boots.boots : [];
  const opsBootRows = bootList.map((b: any, idx: number) => ({
    id: `boot_${sha1(`${b?.t || b?.startedAt || idx}|${idx}`).slice(0, 24)}`,
    started_at: toIso(b?.t || b?.startedAt, nowIso),
    clean_stop: Boolean(b?.clean ?? b?.cleanStop),
    safe_mode: Boolean(b?.safeMode),
    note: b?.note || b?.endReason ? String(b.note || b.endReason) : null
  }));

  const opsMetricsRows = snap.storageGrowth
    ? [{
        id: `osm_${sha1(JSON.stringify(snap.storageGrowth)).slice(0, 24)}`,
        recorded_at: toIso(snap.storageGrowth.at || snap.storageGrowth.recordedAt, nowIso),
        metrics: snap.storageGrowth
      }]
    : [];

  const chatCacheRows = snap.chatReplies
    .filter((e: any) => e?.key)
    .map((e: any) => ({
      cache_key: String(e.key),
      question_norm: String(e.fp || e.kind || ''),
      reply: JSON.stringify({ reply: e.reply || '', cards: e.cards || null, kind: e.kind || '' }),
      hit_count: Math.max(0, cleanInt(e.hits, 0)),
      updated_at: toIso(e.lastHitAt || e.createdAt, nowIso),
      expires_at: null
    }));

  return {
    maxOrderNumber,
    tables: {
      store_settings: storeSettingsRows,
      staff_credentials: staffCredRows,
      role_permissions: rolePermissionsRows,
      categories: categoryRows,
      subcategories: subcategoryRows,
      product_groups: groupRows,
      products: productRows,
      product_images: imageRows,
      product_sizes: sizeRows,
      product_combo_parts: comboPartRows,
      sales_campaigns: campaignRows,
      promo_codes: promoRows,
      promo_redemptions: redemptionRows,
      customers: customerRows,
      blacklisted_identities: blacklistRows,
      auth_sessions: authSessionRows,
      revoked_sessions: revokedSessionRows,
      volatile_security_state: volatileRows,
      known_devices: knownDeviceRows,
      driver_keys: driverKeyRows,
      integration_tokens: integrationTokenRows,
      orders: orderRows,
      order_items: orderItemRows,
      order_status_history: orderHistoryRows,
      sales_ledger: salesLedgerRows,
      product_feedback: feedbackRows,
      customer_messages: messageRows,
      push_subscriptions: pushSubRows,
      push_order_milestones: pushMilestoneRows,
      vapid_keys: vapidRows,
      direct_chat_threads: chatThreadRows,
      direct_chat_messages: chatMsgRows,
      customer_reports: reportRows,
      trash_items: trashRows,
      audit_logs: auditRows,
      email_queue: emailQueueRows,
      email_bounces: emailBounceRows,
      email_traces: emailTraceRows,
      ops_error_logs: opsErrorRows,
      ops_boot_history: opsBootRows,
      ops_storage_metrics: opsMetricsRows,
      chat_reply_cache: chatCacheRows
    } as Record<string, any[]>
  };
}

const TABLE_CONFLICT_KEYS: Record<string, string> = {
  store_settings: 'id',
  staff_credentials: 'id',
  role_permissions: 'role',
  categories: 'id',
  subcategories: 'id',
  product_groups: 'id',
  products: 'id',
  product_images: 'id',
  product_sizes: 'id',
  product_combo_parts: 'product_id,id',
  sales_campaigns: 'id',
  promo_codes: 'id',
  promo_redemptions: 'id',
  customers: 'customer_number',
  blacklisted_identities: 'id',
  auth_sessions: 'token',
  revoked_sessions: 'token',
  volatile_security_state: 'namespace',
  known_devices: 'id',
  driver_keys: 'id',
  integration_tokens: 'id',
  orders: 'id',
  order_items: 'id',
  order_status_history: 'id',
  sales_ledger: 'id',
  product_feedback: 'id',
  customer_messages: 'id',
  push_subscriptions: 'id',
  push_order_milestones: 'order_id',
  vapid_keys: 'id',
  direct_chat_threads: 'id',
  direct_chat_messages: 'id',
  customer_reports: 'id',
  trash_items: 'id',
  audit_logs: 'id',
  email_queue: 'id',
  email_bounces: 'id',
  email_traces: 'id',
  ops_error_logs: 'id',
  ops_boot_history: 'id',
  ops_storage_metrics: 'id',
  chat_reply_cache: 'cache_key'
};

async function upsertBatches(
  client: SupabaseClient,
  table: string,
  rows: any[],
  onConflict: string,
  batchSize = 200
): Promise<number> {
  if (!rows.length) return 0;
  let written = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const { error } = await client.from(table).upsert(chunk, { onConflict });
    if (error) {
      throw new Error(`${table} upsert failed: ${sanitizeErr(error)}`);
    }
    written += chunk.length;
  }
  return written;
}

async function listBucketObjectNames(client: SupabaseClient, bucket: string): Promise<Set<string>> {
  const names = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await client.storage.from(bucket).list('', { limit: 1000, offset });
    if (error) throw new Error(`storage list(${bucket}) failed: ${sanitizeErr(error)}`);
    if (!data || data.length === 0) break;
    for (const item of data) {
      if (item?.name) names.add(item.name);
    }
    if (data.length < 1000) break;
  }
  return names;
}

export interface BackfillMediaStats {
  bucket: string;
  localCount: number;
  uploaded: number;
  skippedExisting: number;
  errors: string[];
}

export interface SupabaseBackfillReport {
  ok: boolean;
  dryRun: boolean;
  source: string;
  startedAt: string;
  finishedAt: string;
  readiness: SupabaseReadinessReport;
  bucketsEnsured?: { created: string[]; existing: string[]; errors: Array<{ id: string; error: string }> };
  sqlMigrationRequired?: boolean;
  sequenceSynced: boolean;
  sequenceSyncSqlNeeded?: boolean;
  maxOrderNumber: number;
  nextOrderNumber?: number;
  tableCounts: Record<string, { source: number; written: number; remote: number | null }>;
  media: BackfillMediaStats[];
  errors: string[];
}

async function backfillStorageBucket(
  client: SupabaseClient,
  bucket: string,
  files: Array<{ name: string; fullPath: string; contentType: string; cacheControl?: string }>
): Promise<BackfillMediaStats> {
  const stats: BackfillMediaStats = {
    bucket,
    localCount: files.length,
    uploaded: 0,
    skippedExisting: 0,
    errors: []
  };
  if (files.length === 0) return stats;

  let existing: Set<string>;
  try {
    existing = await listBucketObjectNames(client, bucket);
  } catch (err) {
    stats.errors.push(sanitizeErr(err));
    return stats;
  }

  const pending: typeof files = [];
  for (const f of files) {
    if (existing.has(f.name)) {
      stats.skippedExisting++;
    } else {
      pending.push(f);
    }
  }

  const CONCURRENCY = 6;
  for (let i = 0; i < pending.length; i += CONCURRENCY) {
    const batch = pending.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (f) => {
        try {
          const buf = fs.readFileSync(f.fullPath);
          const { error } = await client.storage.from(bucket).upload(f.name, buf, {
            contentType: f.contentType,
            cacheControl: f.cacheControl || '3600',
            upsert: false
          });
          if (error && !/already exists|duplicate/i.test(error.message || '')) {
            stats.errors.push(`${f.name}: ${sanitizeErr(error)}`);
          } else {
            stats.uploaded++;
          }
        } catch (err) {
          stats.errors.push(`${f.name}: ${sanitizeErr(err)}`);
        }
      })
    );
  }
  return stats;
}

function collectLocalMediaFiles(dataDir: string) {
  const imgDir = path.join(dataDir, 'img');
  const ogDir = path.join(dataDir, 'og-cache');
  const profileDir = path.join(dataDir, 'profile_photos');

  const productImages: Array<{ name: string; fullPath: string; contentType: string; cacheControl: string }> = [];
  if (fs.existsSync(imgDir)) {
    for (const f of fs.readdirSync(imgDir)) {
      const m = IMG_FILE_RE.exec(f);
      if (!m) continue;
      productImages.push({
        name: f,
        fullPath: path.join(imgDir, f),
        contentType: IMG_MIME[m[1].toLowerCase()] || 'image/jpeg',
        cacheControl: '31536000'
      });
    }
  }

  const ogImages: Array<{ name: string; fullPath: string; contentType: string; cacheControl: string }> = [];
  if (fs.existsSync(ogDir)) {
    for (const f of fs.readdirSync(ogDir)) {
      const m = /\.(jpe?g|png|webp)$/i.exec(f);
      if (!m) continue;
      ogImages.push({
        name: f,
        fullPath: path.join(ogDir, f),
        contentType: IMG_MIME[m[1].toLowerCase()] || 'image/jpeg',
        cacheControl: '86400'
      });
    }
  }

  const profilePhotos: Array<{ name: string; fullPath: string; contentType: string; cacheControl: string }> = [];
  if (fs.existsSync(profileDir)) {
    for (const f of fs.readdirSync(profileDir)) {
      if (!f.endsWith('.bin')) continue;
      const fullPath = path.join(profileDir, f);
      try {
        const buf = fs.readFileSync(fullPath);
        const kind = sniffPhoto(buf);
        profilePhotos.push({
          name: f,
          fullPath,
          contentType: kind ? MIME_OF[kind] : 'application/octet-stream',
          cacheControl: '3600'
        });
      } catch {
        /* skip unreadable */
      }
    }
  }

  return { productImages, ogImages, profilePhotos };
}

export async function verifySupabaseMigration(opts: {
  dataDir: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{
  ok: boolean;
  checkedAt: string;
  readiness: SupabaseReadinessReport;
  tableCounts: Record<string, { local: number; remote: number | null; match: boolean }>;
  buckets: Record<string, { local: number; remote: number | null }>;
  mismatches: string[];
}> {
  const env = opts.env || process.env;
  const readiness = await checkSupabaseReadiness(env);
  const snap = loadSourceSnapshot(opts.dataDir);
  const built = buildRowsFromSnapshot(opts.dataDir, snap);
  const localMedia = collectLocalMediaFiles(opts.dataDir);
  const client = getSupabaseAdmin(env);

  const tableCounts: Record<string, { local: number; remote: number | null; match: boolean }> = {};
  const mismatches: string[] = [];

  const tableEntries = Object.entries(built.tables);
  const BATCH = 8;
  for (let i = 0; i < tableEntries.length; i += BATCH) {
    const slice = tableEntries.slice(i, i + BATCH);
    const probed = await Promise.all(
      slice.map(async ([tbl, rows]) => {
        if (!client || !readiness.schema.applied) {
          return { tbl, local: rows.length, remote: null as number | null };
        }
        const p = await probeTableCount(client, tbl);
        return { tbl, local: rows.length, remote: p.exists ? (p.count ?? 0) : null };
      })
    );
    for (const { tbl, local, remote } of probed) {
      const match = remote !== null && remote >= local;
      if (client && readiness.schema.applied && !match) {
        mismatches.push(`${tbl}: local=${local}, remote=${remote ?? 'err'}`);
      }
      tableCounts[tbl] = { local, remote, match };
    }
  }

  const buckets: Record<string, { local: number; remote: number | null }> = {
    'product-images': { local: localMedia.productImages.length, remote: null },
    'og-cache': { local: localMedia.ogImages.length, remote: null },
    'profile-photos': { local: localMedia.profilePhotos.length, remote: null }
  };

  if (client && readiness.storage.reachable) {
    await Promise.all(
      Object.keys(buckets).map(async (b) => {
        try {
          const objs = await listBucketObjectNames(client, b);
          buckets[b].remote = objs.size;
          if (objs.size < buckets[b].local) {
            mismatches.push(`bucket:${b}: local=${buckets[b].local}, remote=${objs.size}`);
          }
        } catch {
          buckets[b].remote = null;
        }
      })
    );
  }

  return {
    ok: readiness.readyForBackfill && mismatches.length === 0,
    checkedAt: new Date().toISOString(),
    readiness,
    tableCounts,
    buckets,
    mismatches
  };
}

export async function runSupabaseBackfill(opts: {
  dataDir: string;
  dryRun?: boolean;
  source?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<SupabaseBackfillReport> {
  const startedAt = new Date().toISOString();
  const env = opts.env || process.env;
  const dryRun = Boolean(opts.dryRun);
  const source = opts.source || 'manual';
  const errors: string[] = [];

  const snap = loadSourceSnapshot(opts.dataDir);
  const built = buildRowsFromSnapshot(opts.dataDir, snap);
  const localMedia = collectLocalMediaFiles(opts.dataDir);

  let bucketsEnsured: SupabaseBackfillReport['bucketsEnsured'];
  const client = getSupabaseAdmin(env);

  if (!dryRun && client) {
    const bRes = await ensureSupabaseBuckets(client);
    bucketsEnsured = { created: bRes.created, existing: bRes.existing, errors: bRes.errors };
    if (!bRes.ok) {
      for (const e of bRes.errors) errors.push(`bucket ${e.id}: ${e.error}`);
    }
  }

  const readiness = await checkSupabaseReadiness(env);
  const tableCounts: SupabaseBackfillReport['tableCounts'] = {};
  for (const [tbl, rows] of Object.entries(built.tables)) {
    tableCounts[tbl] = { source: rows.length, written: 0, remote: null };
  }

  let sqlMigrationRequired = false;
  let sequenceSynced = false;
  let sequenceSyncSqlNeeded = false;
  let nextOrderNumber: number | undefined;
  const mediaStats: BackfillMediaStats[] = [
    { bucket: 'product-images', localCount: localMedia.productImages.length, uploaded: 0, skippedExisting: 0, errors: [] },
    { bucket: 'og-cache', localCount: localMedia.ogImages.length, uploaded: 0, skippedExisting: 0, errors: [] },
    { bucket: 'profile-photos', localCount: localMedia.profilePhotos.length, uploaded: 0, skippedExisting: 0, errors: [] }
  ];

  if (!dryRun) {
    if (!client) {
      errors.push('Supabase credentials are absent from this runtime.');
    } else {
      // Upload storage media idempotently even before SQL tables exist
      if (readiness.storage.reachable) {
        mediaStats[0] = await backfillStorageBucket(client, 'product-images', localMedia.productImages);
        mediaStats[1] = await backfillStorageBucket(client, 'og-cache', localMedia.ogImages);
        mediaStats[2] = await backfillStorageBucket(client, 'profile-photos', localMedia.profilePhotos);
        for (const m of mediaStats) {
          for (const me of m.errors) errors.push(`[${m.bucket}] ${me}`);
        }
      }

      if (!readiness.schema.applied) {
        sqlMigrationRequired = true;
        errors.push(
          `SQL schema is not applied yet (${readiness.schema.tablesPresent.length}/${readiness.schema.tablesChecked} core tables present). Run supabase/migrations/001_initial_schema.sql in Supabase SQL Editor first.`
        );
      } else {
        // Ordered upsert respecting foreign keys
        const orderedTables = Object.keys(TABLE_CONFLICT_KEYS);
        for (const tbl of orderedTables) {
          const rows = built.tables[tbl] || [];
          try {
            if (tbl === 'order_items' && rows.length > 0) {
              const oids = [...new Set(rows.map((r: any) => String(r?.order_id || '')).filter(Boolean))];
              if (oids.length) {
                await client.from('order_items').delete().in('order_id', oids);
              }
            }
            const written = await upsertBatches(client, tbl, rows, TABLE_CONFLICT_KEYS[tbl]);
            const probed = await probeTableCount(client, tbl);
            tableCounts[tbl] = { source: rows.length, written, remote: probed.exists ? probed.count : null };
          } catch (err) {
            const msg = sanitizeErr(err);
            if (/schema cache|PGRST205|does not exist/i.test(msg)) {
              sqlMigrationRequired = true;
            }
            errors.push(msg);
          }
        }

        // Advance order_number, ov, and pv sequences safely (auto-install 003_scalability_optimizations.sql / 002_stage2_helpers.sql if PAT is available)
        try {
          const minOv = cleanInt(snap.store?.ov, 0);
          const minPv = cleanInt(snap.store?.pv, 0);
          let { data, error } = await client.rpc('rpc_sync_runtime_seqs', {
            p_min_order: built.maxOrderNumber,
            p_min_ov: minOv,
            p_min_pv: minPv
          });
          if (error && (/PGRST202|could not find the function/i.test(error.message || '') || error.code === 'PGRST202')) {
            const patPresent = getSupabaseConfigStatus(env).accessTokenPresent;
            const optSqlPath = resolveMigrationFile(opts.dataDir, '003_scalability_optimizations.sql');
            if (patPresent && optSqlPath) {
              const optSql = fs.readFileSync(optSqlPath, 'utf8');
              const applied = await applySupabaseSqlViaManagementApi(optSql, env);
              if (applied.ok) {
                await new Promise((r) => setTimeout(r, 1500));
                const retry = await client.rpc('rpc_sync_runtime_seqs', {
                  p_min_order: built.maxOrderNumber,
                  p_min_ov: minOv,
                  p_min_pv: minPv
                });
                data = retry.data;
                error = retry.error;
              }
            }
          }
          if (error && (/PGRST202|could not find the function/i.test(error.message || '') || error.code === 'PGRST202')) {
            // Fallback to legacy 002 order_number helper
            let legacy = await client.rpc('rpc_sync_order_number_seq', { p_min_val: built.maxOrderNumber });
            if (legacy.error && (/PGRST202|could not find the function/i.test(legacy.error.message || '') || legacy.error.code === 'PGRST202')) {
              const patPresent = getSupabaseConfigStatus(env).accessTokenPresent;
              const helperSqlPath = resolveMigrationFile(opts.dataDir, '002_stage2_helpers.sql');
              if (patPresent && helperSqlPath) {
                const helperSql = fs.readFileSync(helperSqlPath, 'utf8');
                const applied = await applySupabaseSqlViaManagementApi(helperSql, env);
                if (applied.ok) {
                  await new Promise((r) => setTimeout(r, 1500));
                  legacy = await client.rpc('rpc_sync_order_number_seq', { p_min_val: built.maxOrderNumber });
                }
              }
            }
            data = legacy.data;
            error = legacy.error;
          }
          if (error) {
            if (/PGRST202|could not find the function/i.test(error.message || '') || error.code === 'PGRST202') {
              sequenceSyncSqlNeeded = true;
            }
            errors.push(`rpc_sync_runtime_seqs: ${sanitizeErr(error)}`);
          } else {
            sequenceSynced = Boolean(data?.ok);
            nextOrderNumber = Number(data?.lastValue ?? built.maxOrderNumber) + 1;
          }
        } catch (err) {
          errors.push(`rpc_sync_runtime_seqs: ${sanitizeErr(err)}`);
        }
      }
    }
  }

  const report: SupabaseBackfillReport = {
    ok: errors.length === 0 && (dryRun || readiness.schema.applied),
    dryRun,
    source,
    startedAt,
    finishedAt: new Date().toISOString(),
    readiness,
    ...(bucketsEnsured ? { bucketsEnsured } : {}),
    ...(sqlMigrationRequired ? { sqlMigrationRequired: true } : {}),
    sequenceSynced,
    ...(sequenceSyncSqlNeeded ? { sequenceSyncSqlNeeded: true } : {}),
    maxOrderNumber: built.maxOrderNumber,
    ...(nextOrderNumber !== undefined ? { nextOrderNumber } : {}),
    tableCounts,
    media: mediaStats,
    errors
  };

  // Persist non-secret summary report alongside dataDir for safe inspection
  try {
    const outPath = path.join(opts.dataDir, 'supabase_backfill_report.json');
    fs.mkdirSync(opts.dataDir, { recursive: true });
    fs.writeFileSync(outPath + '.tmp', JSON.stringify(report, null, 2));
    fs.renameSync(outPath + '.tmp', outPath);
  } catch {
    /* non-fatal */
  }

  return report;
}

function resolveMigrationFile(dataDir: string, filename: string): string | null {
  const candidates = [
    path.resolve(dataDir, '..', 'supabase', 'migrations', filename),
    path.resolve(process.cwd(), 'supabase', 'migrations', filename)
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

/**
 * Safe, non-blocking startup check executed once when server.ts boots.
 * 1. Provisions missing Storage buckets if Storage API is reachable.
 * 2. Applies 001_initial_schema.sql automatically if pending and SUPABASE_ACCESS_TOKEN is present.
 * 3. Refreshes non-secret readiness status file.
 * 4. Runs idempotent Stage 2 bootstrap backfill when schema is applied
 *    and either tables are empty or incomplete from a prior partial run.
 */
export async function runStage2BootstrapOnBoot(opts: {
  dataDir: string;
  env?: NodeJS.ProcessEnv;
  log?: (msg: string) => void;
}): Promise<void> {
  const env = opts.env || process.env;
  const log = opts.log || ((m: string) => console.log(m));
  const status = getSupabaseConfigStatus(env);

  const writeBootStatus = (extra: Record<string, any>) => {
    try {
      const p = path.join(opts.dataDir, 'supabase_boot_status.json');
      fs.mkdirSync(opts.dataDir, { recursive: true });
      fs.writeFileSync(p + '.tmp', JSON.stringify({ checkedAt: new Date().toISOString(), ...extra }, null, 2));
      fs.renameSync(p + '.tmp', p);
    } catch {
      /* non-fatal */
    }
  };

  let autoConnect: SupabaseAutoConnectResult | undefined;

  // If SUPABASE_URL/SERVICE_ROLE_KEY are missing, or fail auth (e.g. stale key / wrong project),
  // automatically resolve the active project's URL & service_role key in memory via SUPABASE_ACCESS_TOKEN.
  let currentStatus = status;
  if (!currentStatus.configured && currentStatus.accessTokenPresent && !isSupabaseAccessTokenInvalid(env)) {
    log('[supabase] SUPABASE_ACCESS_TOKEN present without URL/service key — auto-connecting via Management API...');
    autoConnect = await autoResolveSupabaseFromAccessToken(env);
    currentStatus = getSupabaseConfigStatus(env);
    if (autoConnect.ok) {
      log(`[supabase] auto-connected to project "${autoConnect.projectName}" (${autoConnect.projectRefHint})`);
    } else {
      log('[supabase] running in local store mode (cloud auto-connect unavailable; update Supabase Secrets to enable cloud sync).');
    }
  }

  if (!currentStatus.configured) {
    writeBootStatus({
      configured: false,
      fallbackMode: 'local',
      ...(autoConnect ? { autoConnect } : {}),
      env: {
        SUPABASE_URL: currentStatus.urlPresent ? 'PRESENT' : 'ABSENT',
        SUPABASE_ANON_KEY: currentStatus.anonKeyPresent ? 'PRESENT' : 'ABSENT',
        SUPABASE_SERVICE_ROLE_KEY: currentStatus.serviceRoleKeyPresent ? 'PRESENT' : 'ABSENT',
        SUPABASE_ACCESS_TOKEN: currentStatus.accessTokenPresent ? 'PRESENT' : 'ABSENT'
      }
    });
    log(
      `[supabase] credentials absent in current process (URL=${currentStatus.urlPresent ? 'PRESENT' : 'ABSENT'}, ANON=${currentStatus.anonKeyPresent ? 'PRESENT' : 'ABSENT'}, SERVICE_ROLE=${currentStatus.serviceRoleKeyPresent ? 'PRESENT' : 'ABSENT'})`
    );
    return;
  }

  try {
    let readiness = await checkSupabaseReadiness(env);
    const extractAuthFailure = (r: SupabaseReadinessReport): string | null => {
      if (r.storage.reachable || r.schema.applied || r.schema.tablesPresent.length > 0) return null;
      const combined = `${r.storage.error || ''} ${r.schema.error || ''}`.trim();
      if (isSupabaseAuthError(combined)) {
        return r.schema.error || r.storage.error || 'Supabase credentials rejected';
      }
      return null;
    };

    let authErr = extractAuthFailure(readiness);

    if (authErr && currentStatus.accessTokenPresent && !autoConnect && !isSupabaseAccessTokenInvalid(env)) {
      log('[supabase] configured key rejected by remote project — checking SUPABASE_ACCESS_TOKEN...');
      autoConnect = await autoResolveSupabaseFromAccessToken(env);
      currentStatus = getSupabaseConfigStatus(env);
      if (autoConnect.ok) {
        log(`[supabase] auto-connected to project "${autoConnect.projectName}" (${autoConnect.projectRefHint})`);
        readiness = await checkSupabaseReadiness(env);
        authErr = extractAuthFailure(readiness);
      }
    }

    if (authErr) {
      markSupabaseAuthInvalid(authErr, env);
      cancelPendingSupabaseWritesOnAuthFailure();
      writeBootStatus({
        configured: true,
        authValid: false,
        fallbackMode: 'local',
        authError: authErr,
        accessTokenPresent: currentStatus.accessTokenPresent,
        ...(autoConnect ? { autoConnect } : {}),
        readiness
      });
      log(
        '[supabase] remote credentials were not accepted — local store fallback is active (update SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ACCESS_TOKEN in Secrets to enable cloud sync).'
      );
      return;
    }

    const bucketRes = await ensureSupabaseBuckets(getSupabaseAdmin(env));
    if (!bucketRes.ok) {
      const bucketErr = bucketRes.errors.map((e) => e.error).join('; ');
      if (isSupabaseAuthError(bucketErr)) {
        markSupabaseAuthInvalid(bucketErr, env);
        cancelPendingSupabaseWritesOnAuthFailure();
        writeBootStatus({
          configured: true,
          authValid: false,
          fallbackMode: 'local',
          authError: bucketErr,
          accessTokenPresent: currentStatus.accessTokenPresent,
          ...(autoConnect ? { autoConnect } : {}),
          readiness
        });
        log(
          '[supabase] storage credentials were not accepted — local store fallback is active (update SUPABASE_SERVICE_ROLE_KEY in Secrets to enable cloud sync).'
        );
        return;
      }
      log(`[supabase] storage bucket check notice: ${bucketErr}`);
    } else if (bucketRes.created.length > 0) {
      log(`[supabase] created Storage bucket(s): ${bucketRes.created.join(', ')}`);
      readiness = await checkSupabaseReadiness(env);
    }

    let schemaAppliedAutomatically = false;
    let schemaApplyError: string | undefined;

    if (
      !readiness.schema.applied &&
      currentStatus.accessTokenPresent &&
      !isSupabaseAccessTokenInvalid(env) &&
      env.SUPABASE_AUTO_BACKFILL !== 'off'
    ) {
      const schemaPath = resolveMigrationFile(opts.dataDir, '001_initial_schema.sql');
      if (schemaPath) {
        log('[supabase] SQL schema pending & SUPABASE_ACCESS_TOKEN present — applying 001_initial_schema.sql automatically...');
        const sqlText = fs.readFileSync(schemaPath, 'utf8');
        const applyRes = await applySupabaseSqlViaManagementApi(sqlText, env);
        if (!applyRes.ok) {
          schemaApplyError = applyRes.error || 'Unknown Management API error';
          log(`[supabase] automatic SQL migration skipped (${isSupabaseAccessTokenInvalid(env) ? 'access token rejected' : schemaApplyError})`);
        } else {
          schemaAppliedAutomatically = true;
          log('[supabase] 001_initial_schema.sql executed cleanly; waiting for PostgREST schema cache reload...');
          for (let attempt = 0; attempt < 6; attempt++) {
            await new Promise((r) => setTimeout(r, 1200));
            readiness = await checkSupabaseReadiness(env);
            if (readiness.schema.applied) break;
          }
        }
      }
    }

    const RPC_SCHEMA_REVISION = '003_gen_random_uuid_v1';
    const RLS_LOCKDOWN_REVISION = '004_rls_and_storage_lockdown_v1';
    let prevBootStatus: Record<string, any> | null = null;
    try {
      const prevPath = path.join(opts.dataDir, 'supabase_boot_status.json');
      if (fs.existsSync(prevPath)) {
        prevBootStatus = JSON.parse(fs.readFileSync(prevPath, 'utf8'));
      }
    } catch { /* ignore */ }
    let appliedRpcRevision: string | undefined =
      typeof prevBootStatus?.rpcSchemaRevision === 'string' ? prevBootStatus.rpcSchemaRevision : undefined;
    let appliedRlsRevision: string | undefined =
      typeof prevBootStatus?.rlsLockdownRevision === 'string' ? prevBootStatus.rlsLockdownRevision : undefined;

    if (
      readiness.schema.applied &&
      currentStatus.accessTokenPresent &&
      !isSupabaseAccessTokenInvalid(env) &&
      appliedRlsRevision !== RLS_LOCKDOWN_REVISION
    ) {
      const rlsPath = resolveMigrationFile(opts.dataDir, '004_rls_and_storage_lockdown.sql');
      if (rlsPath) {
        log('[supabase] applying 004_rls_and_storage_lockdown.sql automatically...');
        const rlsRes = await applySupabaseSqlViaManagementApi(fs.readFileSync(rlsPath, 'utf8'), env);
        if (rlsRes.ok) {
          appliedRlsRevision = RLS_LOCKDOWN_REVISION;
          log('[supabase] 004_rls_and_storage_lockdown.sql applied cleanly.');
        } else {
          log(`[supabase] 004_rls_and_storage_lockdown.sql apply notice: ${rlsRes.error || 'unknown'}`);
        }
      }
    }

    log(
      `[supabase] status: storage=${readiness.storage.reachable ? 'ok' : 'down'} buckets=${readiness.storage.bucketsReady.length}/4 schema=${readiness.schema.applied ? 'applied' : 'pending'} (${readiness.schema.tablesPresent.length}/${readiness.schema.tablesChecked})`
    );
    writeBootStatus({
      configured: true,
      accessTokenPresent: currentStatus.accessTokenPresent,
      ...(autoConnect ? { autoConnect } : {}),
      ...(schemaAppliedAutomatically ? { schemaAppliedAutomatically: true } : {}),
      ...(schemaApplyError ? { schemaApplyError } : {}),
      ...(appliedRpcRevision ? { rpcSchemaRevision: appliedRpcRevision } : {}),
      ...(appliedRlsRevision ? { rlsLockdownRevision: appliedRlsRevision } : {}),
      readiness
    });

    if (readiness.schema.applied) {
      clearSupabaseSchemaPending();
    } else {
      markSupabaseSchemaPending(
        `SQL schema pending (${readiness.schema.tablesPresent.length}/${readiness.schema.tablesChecked} tables)`,
        env
      );
    }

    if (env.SUPABASE_AUTO_BACKFILL === 'off') {
      return;
    }

    if (!readiness.schema.applied) {
      const report = await runSupabaseBackfill({ dataDir: opts.dataDir, dryRun: false, source: 'boot-schema-pending', env });
      const mediaErrorCount = report.media.reduce((sum, m) => sum + m.errors.length, 0);
      log(
        `[supabase] SQL schema not applied yet (${readiness.schema.tablesPresent.length}/${readiness.schema.tablesChecked} tables); media synced (mediaErrors=${mediaErrorCount})`
      );
      return;
    }

    const client = getSupabaseAdmin(env);
    if (!client) return;

    // Ensure 003_scalability_optimizations.sql RPC/sequences are installed and upgraded to gen_random_uuid()
    try {
      const seqProbe = await client.rpc('rpc_sync_runtime_seqs', { p_min_order: 0, p_min_ov: 0, p_min_pv: 0 });
      const missingSeqRpc = Boolean(
        seqProbe.error && (/PGRST202|could not find the function/i.test(seqProbe.error.message || '') || seqProbe.error.code === 'PGRST202')
      );
      const needsRpcUpgrade = missingSeqRpc || appliedRpcRevision !== RPC_SCHEMA_REVISION;
      if (needsRpcUpgrade && currentStatus.accessTokenPresent && !isSupabaseAccessTokenInvalid(env)) {
        const optSqlPath = resolveMigrationFile(opts.dataDir, '003_scalability_optimizations.sql');
        if (optSqlPath) {
          log('[supabase] applying updated 003_scalability_optimizations.sql RPC definitions...');
          const optRes = await applySupabaseSqlViaManagementApi(fs.readFileSync(optSqlPath, 'utf8'), env);
          if (optRes.ok) {
            appliedRpcRevision = RPC_SCHEMA_REVISION;
            writeBootStatus({
              configured: true,
              accessTokenPresent: status.accessTokenPresent,
              ...(schemaAppliedAutomatically ? { schemaAppliedAutomatically: true } : {}),
              ...(schemaApplyError ? { schemaApplyError } : {}),
              rpcSchemaRevision: appliedRpcRevision,
              readiness
            });
            await new Promise((r) => setTimeout(r, 1200));
            await client.rpc('rpc_sync_runtime_seqs', { p_min_order: 0, p_min_ov: 0, p_min_pv: 0 });
            log('[supabase] 003_scalability_optimizations.sql RPCs upgraded cleanly.');
          } else {
            log(`[supabase] 003_scalability_optimizations.sql apply warning: ${optRes.error || 'unknown'}`);
          }
        }
      }
    } catch { /* non-fatal */ }

    const [pSettings, pProducts, pOrders, pCustomers] = await Promise.all([
      probeTableCount(client, 'store_settings'),
      probeTableCount(client, 'products'),
      probeTableCount(client, 'orders'),
      probeTableCount(client, 'customers')
    ]);

    const settingsCount = pSettings.count ?? 0;
    const productsCount = pProducts.count ?? 0;
    const ordersCount = pOrders.count ?? 0;
    const customersCount = pCustomers.count ?? 0;

    const isFreshEmptySchema =
      settingsCount === 0 && productsCount === 0 && ordersCount === 0 && customersCount === 0;

    if (!isFreshEmptySchema) {
      const verify = await verifySupabaseMigration({ dataDir: opts.dataDir, env });
      if (verify.mismatches.length > 0) {
        log(`[supabase] detected ${verify.mismatches.length} mismatch(es) on boot — running Stage 2 reconcile backfill...`);
        const reconcile = await runSupabaseBackfill({ dataDir: opts.dataDir, dryRun: false, source: 'stage2-reconcile', env });
        log(
          reconcile.ok
            ? `[supabase] Stage 2 reconcile SUCCEEDED (seqSynced=${reconcile.sequenceSynced})`
            : `[supabase] Stage 2 reconcile FINISHED WITH ERRORS: seqSynced=${reconcile.sequenceSynced}, errors=${reconcile.errors.length}`
        );
        return;
      }
      log(
        `[supabase] already populated (settings=${settingsCount}, products=${productsCount}, orders=${ordersCount}, customers=${customersCount}); verify=MATCH`
      );
      try {
        const outPath = path.join(opts.dataDir, 'supabase_backfill_report.json');
        fs.writeFileSync(outPath + '.tmp', JSON.stringify({ source: 'boot-verify', ...verify }, null, 2));
        fs.renameSync(outPath + '.tmp', outPath);
      } catch {
        /* non-fatal */
      }
      return;
    }

    log('[supabase] empty schema detected — running Stage 2 idempotent data & media backfill...');
    const report = await runSupabaseBackfill({ dataDir: opts.dataDir, dryRun: false, source: 'stage2-boot', env });
    log(
      report.ok
        ? `[supabase] Stage 2 backfill SUCCEEDED (seqSynced=${report.sequenceSynced})`
        : `[supabase] Stage 2 backfill FINISHED WITH ERRORS: seqSynced=${report.sequenceSynced}, errors=${report.errors.length}`
    );
  } catch (err) {
    const safeMsg = sanitizeErr(err);
    writeBootStatus({ configured: true, accessTokenPresent: status.accessTokenPresent, error: safeMsg });
    log(`[supabase] boot check failed safely: ${safeMsg}`);
  }
}
