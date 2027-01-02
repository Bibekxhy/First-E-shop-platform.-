import { SHOP } from '../shopConfig.ts';
import { encryptSecretAtRest, decryptSecretAtRest } from '../auth/credentialStore.ts';
import {
  fetchAllRows,
  isSupabaseConfigured,
  requireSupabaseAdmin,
  sanitizeErr
} from './supabaseAdmin.ts';
import {
  cleanInt,
  deleteByIds,
  normEmail,
  normPhone,
  sha1,
  toIso,
  upsertBatches
} from './repo/repoUtils.ts';
import {
  saveBlacklistStateInSupabase,
  upsertCustomerInSupabase,
  upsertPromoInSupabase
} from './repo/ordersAndCustomersRepo.ts';
import { upsertFeedbackInSupabase } from './repo/engagementRepo.ts';
import { healCorruptedOrderItems } from '../ops/guardian.ts';

export { normPhone, normEmail } from './repo/repoUtils.ts';
export * from './repo/ordersAndCustomersRepo.ts';
export * from './repo/engagementRepo.ts';
export * from './repo/opsAndSecurityRepo.ts';

export interface HydratedSupabaseState {
  /** True when the live Supabase database has existing shop records (even if some sections like products or promos are intentionally empty). */
  hasLiveStore: boolean;
  shared: {
    groups: any[];
    settings: any;
    orders: any[];
    customers: any[];
    messages: any[];
    directChats: any[];
    salesLedger: any[];
    feedback: any[];
    reports: any[];
    blacklistedPhones: any[];
    blacklistedEmails: any[];
    promos: any[];
    gv: number;
    sv: number;
    ov: number;
    mv: number;
    cv: number;
    pv: number;
  };
  credentials: {
    ownerId?: string;
    ownerPasswordHash?: string;
    serviceId?: string;
    servicePasskeyHash?: string;
    recoveryEmail?: string;
    recoveryPhone?: string;
    mailUser?: string;
    mailAppPassword?: string;
    envFp?: Record<string, string>;
    isOwnerConfigured?: boolean;
  } | null;
  rolePermissions: Record<string, any> | null;
  customerFavourites: Record<string, string[]>;
  customerProfilePhotos: Array<{ customerNumber: string; version: number; path: string | null }>;
  sessions: any[];
  replacedTokens: Array<[string, number]>;
  blacklistedTokens: Array<[string, { at: number; reason?: string }]>;
  volatileParts: Record<string, unknown>;
  specialState: {
    appActivity: any[] | null;
    appNotes: Record<string, any[]> | null;
    custLastSpots: Record<string, any> | null;
    driverSecretHex: string | null;
    emailProvider: any | null;
  };
  knownDevices: { owner: any[]; manager: any[] };
  driverKeys: any[];
  integrationTokens: any[];
  orderProofs: Record<string, { at: string; by: string; image: string }>;
  trashItems: any[];
  emailQueue: {
    jobs: Array<any & { bodyText?: string; bodyHtml?: string | null }>;
    bounced: Array<[string, { at: string; reason: string }]>;
    traces: any[];
    provider: any | null;
  };
  pushStore: {
    subscriptions: Record<string, any[]>;
    pushedMilestones: Record<string, any>;
  };
  vapidKeys: { publicKey: string; privateKey: string } | null;
  chatReplyEntries: any[];
}

export interface SupabaseTableSnapshot {
  store_settings: any[];
  staff_credentials: any[];
  role_permissions: any[];
  product_groups: any[];
  products: any[];
  product_images: any[];
  product_sizes: any[];
  product_combo_parts: any[];
  sales_campaigns: any[];
  promo_codes: any[];
  promo_redemptions: any[];
  customers: any[];
  blacklisted_identities: any[];
  customer_favourites: any[];
  auth_sessions: any[];
  revoked_sessions: any[];
  volatile_security_state: any[];
  known_devices: any[];
  driver_keys: any[];
  integration_tokens: any[];
  orders: any[];
  order_items: any[];
  sales_ledger: any[];
  product_feedback: any[];
  customer_messages: any[];
  push_subscriptions: any[];
  push_order_milestones: any[];
  vapid_keys: any[];
  direct_chat_threads: any[];
  direct_chat_messages: any[];
  customer_reports: any[];
  trash_items: any[];
  email_queue: any[];
  email_bounces: any[];
  email_traces: any[];
  chat_reply_cache: any[];
}

/** Pure reconstruction of runtime app state from PostgreSQL rows. */
export function reconstructStateFromRows(rows: Partial<SupabaseTableSnapshot>, nowMs = Date.now()): HydratedSupabaseState {
  const stRow = (rows.store_settings || [])[0] || {};
  const credRow = (rows.staff_credentials || [])[0] || null;
  const hasLiveStore =
    (rows.store_settings || []).length > 0 ||
    (rows.product_groups || []).length > 0 ||
    (rows.products || []).length > 0 ||
    (rows.orders || []).length > 0 ||
    (rows.customers || []).length > 0 ||
    (rows.staff_credentials || []).length > 0 ||
    (rows.promo_codes || []).length > 0;
  const campaigns = rows.sales_campaigns || [];
  const storeDiscCamp = campaigns.find((c: any) => c?.id === 'store_discount_default' || c?.kind === 'store_discount');
  const catSaleCamp = campaigns.find((c: any) => c?.id === 'category_sale_default' || c?.kind === 'category_sale');

  const extra = stRow.extra && typeof stRow.extra === 'object' ? { ...stRow.extra } : {};
  const settings: any = {
    ...extra,
    shopName: stRow.shop_name ?? extra.shopName ?? SHOP.appName,
    shopNameColor: stRow.shop_name_color ?? extra.shopNameColor ?? '#ffffff',
    location: stRow.location ?? extra.location ?? 'Kathmandu, Nepal',
    ...(stRow.logo_url != null ? { logoUrl: stRow.logo_url } : {}),
    ...(stRow.home_banner_url != null ? { homeBannerUrl: stRow.home_banner_url } : {}),
    curvedTitle: stRow.curved_title !== undefined ? Boolean(stRow.curved_title) : Boolean(extra.curvedTitle),
    theme: stRow.theme === 'dark' ? 'dark' : 'light',
    phone: stRow.phone ?? extra.phone ?? '',
    whatsapp: stRow.whatsapp ?? extra.whatsapp ?? '',
    email: stRow.email ?? extra.email ?? '',
    ...(stRow.email_before_repair != null ? { emailBeforeRepair: stRow.email_before_repair } : {}),
    tiktokFb: stRow.tiktok_fb ?? extra.tiktokFb ?? '',
    ...(stRow.facebook_url != null ? { facebookUrl: stRow.facebook_url } : {}),
    ...(stRow.instagram_url != null ? { instagramUrl: stRow.instagram_url } : {}),
    ...(stRow.tiktok_url != null ? { tiktokUrl: stRow.tiktok_url } : {}),
    deliveryFee: stRow.delivery_fee != null ? Number(stRow.delivery_fee) : (extra.deliveryFee ?? 100),
    ...(stRow.delivery_info != null ? { deliveryInfo: stRow.delivery_info } : {}),
    ...(stRow.return_policy != null ? { returnPolicy: stRow.return_policy } : {}),
    ...(stRow.privacy_notice != null ? { privacyNotice: stRow.privacy_notice } : {}),
    ...(stRow.default_delivery_phone != null ? { defaultDeliveryPhone: stRow.default_delivery_phone } : {}),
    deliveryDriverPhones: Array.isArray(stRow.delivery_driver_phones) ? stRow.delivery_driver_phones : (extra.deliveryDriverPhones || []),
    isOwnerConfigured: Boolean(stRow.is_owner_configured || credRow?.is_owner_configured),
    ...(stRow.card_bg_color != null ? { cardBgColor: stRow.card_bg_color } : {}),
    ...(stRow.card_order_button_color != null ? { cardOrderButtonColor: stRow.card_order_button_color } : {}),
    ...(stRow.card_order_button_text != null ? { cardOrderButtonText: stRow.card_order_button_text } : {}),
    ...(stRow.card_button_text_color != null ? { cardButtonTextColor: stRow.card_button_text_color } : {}),
    ...(stRow.card_price_color != null ? { cardPriceColor: stRow.card_price_color } : {}),
    ...(stRow.card_text_color != null ? { cardTextColor: stRow.card_text_color } : {}),
    discountPercent: stRow.discount_percent != null
      ? Number(stRow.discount_percent)
      : (storeDiscCamp ? Number(storeDiscCamp.discount_percent) || 0 : (extra.discountPercent ?? 0)),
    isDiscountActive: stRow.is_discount_active !== undefined
      ? Boolean(stRow.is_discount_active)
      : (storeDiscCamp ? Boolean(storeDiscCamp.active) : Boolean(extra.isDiscountActive)),
    ...(stRow.home_theme != null ? { homeTheme: stRow.home_theme } : {}),
    categorySale: stRow.category_sale || (catSaleCamp ? {
      active: Boolean(catSaleCamp.active),
      allCategories: Boolean(catSaleCamp.all_categories),
      categoryIds: Array.isArray(catSaleCamp.category_ids) ? catSaleCamp.category_ids : [],
      salePrice: Number(catSaleCamp.sale_price) || 0,
      discountPercent: Number(catSaleCamp.discount_percent) || 0,
      ...(catSaleCamp.timer_value != null ? { timerValue: Number(catSaleCamp.timer_value) } : {}),
      ...(catSaleCamp.timer_unit ? { timerUnit: catSaleCamp.timer_unit } : {}),
      ...(catSaleCamp.ends_at != null ? { endsAt: Number(catSaleCamp.ends_at) } : {}),
      ...(catSaleCamp.theme_id ? { themeId: catSaleCamp.theme_id } : {})
    } : extra.categorySale),
    customCategories: Array.isArray(stRow.custom_categories) ? stRow.custom_categories : (extra.customCategories || []),
    removedCategoryIds: Array.isArray(stRow.removed_category_ids) ? stRow.removed_category_ids : (extra.removedCategoryIds || []),
    removeAnimation: Boolean(stRow.remove_animation),
    removedAnimations: stRow.removed_animations && typeof stRow.removed_animations === 'object' ? stRow.removed_animations : {},
    disabledAnimationClasses: stRow.disabled_animation_classes && typeof stRow.disabled_animation_classes === 'object' ? stRow.disabled_animation_classes : {},
    categoryTree: Array.isArray(stRow.category_tree) ? stRow.category_tree : (extra.categoryTree || [])
  };
  if (credRow?.recovery_email && !settings.recoveryEmail) {
    settings.recoveryEmail = credRow.recovery_email;
  }

  let rolePermissions: Record<string, any> | null = null;
  if ((rows.role_permissions || []).length > 0) {
    rolePermissions = {};
    for (const rp of rows.role_permissions!) {
      if (rp?.role) rolePermissions[rp.role] = rp.permissions || {};
    }
  }

  // Catalog reconstruction
  const imagesByProd = new Map<string, any[]>();
  for (const img of rows.product_images || []) {
    if (!img?.product_id) continue;
    const arr = imagesByProd.get(img.product_id) || [];
    arr.push(img);
    imagesByProd.set(img.product_id, arr);
  }
  const sizesByProd = new Map<string, any[]>();
  for (const sz of rows.product_sizes || []) {
    if (!sz?.product_id) continue;
    const arr = sizesByProd.get(sz.product_id) || [];
    arr.push(sz);
    sizesByProd.set(sz.product_id, arr);
  }
  const comboByProd = new Map<string, any[]>();
  for (const cp of rows.product_combo_parts || []) {
    if (!cp?.product_id) continue;
    const arr = comboByProd.get(cp.product_id) || [];
    arr.push(cp);
    comboByProd.set(cp.product_id, arr);
  }

  const itemsByGroup = new Map<string, any[]>();
  const rawProducts = [...(rows.products || [])].sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  for (const p of rawProducts) {
    if (!p?.id || !p?.group_id) continue;
    const imgs = (imagesByProd.get(p.id) || []).slice().sort((a, b) => (a.slot_index - b.slot_index) || (a.angle_index - b.angle_index));
    const fronts: string[] = [];
    const backs: string[] = [];
    const extras: string[][] = [];
    let hasBack = false;
    let hasExtra = false;
    for (const im of imgs) {
      const slot = Math.max(0, Number(im.slot_index) || 0);
      if (im.kind === 'front') {
        fronts[slot] = im.url;
      } else if (im.kind === 'back') {
        backs[slot] = im.url;
        hasBack = true;
      } else if (im.kind === 'extra_angle') {
        if (!extras[slot]) extras[slot] = [];
        extras[slot][Math.max(0, Number(im.angle_index) || 0)] = im.url;
        hasExtra = true;
      }
    }
    const cleanFronts = fronts.filter((x) => typeof x === 'string' && x);
    const szs = (sizesByProd.get(p.id) || [])
      .filter((s) => s.is_available !== false)
      .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0))
      .map((s) => String(s.size_label));
    const cps = (comboByProd.get(p.id) || [])
      .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0))
      .map((cp) => ({
        id: String(cp.id),
        ...(cp.name != null ? { name: cp.name } : {}),
        price: Number(cp.price) || 0,
        imageUrl: String(cp.image_url || '')
      }));

    const item: any = {
      id: String(p.id),
      groupId: String(p.group_id),
      name: String(p.name || ''),
      price: Number(p.price) || 0,
      imageUrl: String(p.image_url || cleanFronts[0] || ''),
      images: cleanFronts.length ? cleanFronts : (p.image_url ? [String(p.image_url)] : []),
      ...(hasBack ? { backImages: backs.map((x) => x || '') } : {}),
      ...(hasExtra ? { extraAngles: extras.map((a) => (Array.isArray(a) ? a.filter(Boolean) : [])) } : {}),
      category: String(p.category || ''),
      ...(p.subcategory != null ? { subcategory: p.subcategory } : {}),
      gender: p.gender === 'men' || p.gender === 'women' ? p.gender : 'unisex',
      ...(p.needs_gender_review ? { needsGenderReview: true } : {}),
      ...(p.description != null ? { description: p.description } : {}),
      ...(p.size_chart != null ? { sizeChart: p.size_chart } : {}),
      ...(p.token != null ? { token: p.token } : {}),
      ...(p.code != null ? { code: p.code } : {}),
      ...(p.slug != null ? { slug: p.slug } : {}),
      ...(p.slug_source_name != null ? { slugSourceName: p.slug_source_name } : {}),
      ...(Array.isArray(p.slug_history) && p.slug_history.length ? { slugHistory: p.slug_history } : {}),
      ...(p.oos_count ? { oosCount: Number(p.oos_count) } : {}),
      isOutOfStock: Boolean(p.is_out_of_stock),
      ...(p.stock_qty != null ? { stockQty: Number(p.stock_qty) } : {}),
      ...(p.sides ? { sides: true } : {}),
      availableSizes: szs,
      ...(cps.length ? { comboParts: cps } : {}),
      createdAt: p.created_at,
      updatedAt: p.updated_at
    };
    const arr = itemsByGroup.get(String(p.group_id)) || [];
    arr.push(item);
    itemsByGroup.set(String(p.group_id), arr);
  }

  const groups = [...(rows.product_groups || [])]
    .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0))
    .map((g) => ({
      id: String(g.id),
      name: String(g.name || ''),
      category: String(g.category || ''),
      ...(g.subcategory != null ? { subcategory: g.subcategory } : {}),
      gender: g.gender === 'men' || g.gender === 'women' ? g.gender : 'unisex',
      defaultPrice: Number(g.default_price) || 0,
      createdAt: g.created_at,
      updatedAt: g.updated_at,
      items: itemsByGroup.get(String(g.id)) || []
    }));

  // Promos & active redemptions
  const redByPromo = new Map<string, any[]>();
  for (const r of rows.promo_redemptions || []) {
    if (!r || r.released) continue;
    const arr = redByPromo.get(String(r.promo_id)) || [];
    arr.push({
      promoId: String(r.promo_id),
      customerNumber: String(r.customer_number || ''),
      accountKeys: Array.isArray(r.account_keys) ? r.account_keys : [],
      orderId: String(r.order_id || ''),
      ...(r.order_number != null ? { orderNumber: Number(r.order_number) } : {}),
      discountAmount: Number(r.discount_amount) || 0,
      freeDelivery: Boolean(r.free_delivery),
      redeemedAt: r.redeemed_at
    });
    redByPromo.set(String(r.promo_id), arr);
  }
  const promos = (rows.promo_codes || []).map((p) => ({
    id: String(p.id),
    code: String(p.code),
    ...(p.description != null ? { description: p.description } : {}),
    type: p.type,
    value: Number(p.value) || 0,
    ...(p.min_order_amount != null ? { minOrderAmount: Number(p.min_order_amount) } : {}),
    ...(p.max_discount_amount != null ? { maxDiscountAmount: Number(p.max_discount_amount) } : {}),
    allowWithSale: Boolean(p.allow_with_sale),
    onePerCustomer: p.one_per_customer !== false,
    ...(p.max_uses != null ? { maxUses: Number(p.max_uses) } : {}),
    usedCount: Number(p.used_count) || 0,
    ...(p.duration_value != null ? { durationValue: Number(p.duration_value) } : {}),
    ...(p.duration_unit != null ? { durationUnit: p.duration_unit } : {}),
    ...(p.expires_at != null ? { expiresAt: p.expires_at } : {}),
    active: p.active !== false,
    showInAssistant: p.show_in_assistant !== false,
    redemptions: redByPromo.get(String(p.id)) || [],
    createdAt: p.created_at,
    updatedAt: p.updated_at
  }));

  // Customers & Blacklist
  const custBlAt = new Map<string, string>();
  const blacklistedPhones: any[] = [];
  const blacklistedEmails: any[] = [];
  for (const bl of rows.blacklisted_identities || []) {
    if (!bl) continue;
    if (bl.kind === 'customer') {
      const k = String(bl.customer_number || bl.normalized_value || '');
      if (k) custBlAt.set(k, bl.blacklisted_at);
    } else if (bl.kind === 'phone') {
      blacklistedPhones.push({
        phone: String(bl.raw_value || bl.normalized_value || ''),
        ...(bl.customer_number ? { customerNumber: bl.customer_number } : {}),
        ...(bl.name ? { name: bl.name } : {}),
        ...(bl.reason ? { reason: bl.reason } : {}),
        blacklistedAt: bl.blacklisted_at
      });
    } else if (bl.kind === 'email') {
      blacklistedEmails.push({
        email: String(bl.normalized_value || bl.raw_value || ''),
        ...(bl.customer_number ? { customerNumber: bl.customer_number } : {}),
        ...(bl.name ? { name: bl.name } : {}),
        ...(bl.reason ? { reason: bl.reason } : {}),
        blacklistedAt: bl.blacklisted_at
      });
    }
  }

  const custPrefsMap: Record<string, any> = {};
  for (const vs of rows.volatile_security_state || []) {
    if (vs?.namespace === '__cust_prefs' && vs.payload && typeof vs.payload === 'object' && !Array.isArray(vs.payload)) {
      Object.assign(custPrefsMap, vs.payload);
      break;
    }
  }

  const customerProfilePhotos: Array<{ customerNumber: string; version: number; path: string | null }> = [];
  const customers = (rows.customers || []).map((c) => {
    const cNum = String(c.customer_number);
    const pv = Number(c.profile_photo_version) || 0;
    if (pv > 0) {
      customerProfilePhotos.push({ customerNumber: cNum, version: pv, path: c.profile_photo_path || `${cNum}.bin` });
    }
    const blAt = custBlAt.get(cNum);
    const rawPref = custPrefsMap[cNum];
    const cp =
      rawPref && typeof rawPref === 'object' && typeof rawPref.closeGridPopup === 'boolean'
        ? rawPref.closeGridPopup
        : true;
    const rawCols = Number(rawPref?.gridColumns);
    const gc: 1 | 2 | 3 | 4 =
      rawCols === 1 || rawCols === 2 || rawCols === 3 || rawCols === 4 ? rawCols : 4;
    const preferences =
      rawPref && typeof rawPref === 'object'
        ? {
            closeGridPopup: cp,
            gridAnimations: cp ? false : Boolean(rawPref.gridAnimations),
            gridMusic: cp ? false : Boolean(rawPref.gridMusic),
            gridColumns: gc
          }
        : undefined;
    return {
      customerNumber: cNum,
      ...(c.username ? { username: c.username } : {}),
      name: String(c.name || 'Customer'),
      phone: String(c.phone || ''),
      ...(c.email ? { email: c.email } : {}),
      emailVerified: Boolean(c.email_verified),
      ...(c.pass_hash ? { passHash: c.pass_hash } : {}),
      ...(c.login_pin_hash ? { loginPinHash: c.login_pin_hash } : {}),
      district: String(c.district || ''),
      municipality: String(c.municipality || ''),
      wardNo: String(c.ward_no || ''),
      ...(c.place != null ? { place: c.place } : {}),
      ...(c.pin ? { pin: c.pin } : {}),
      ...(c.blacklisted ? { blacklisted: true } : {}),
      ...(c.blacklist_reason ? { blacklistReason: c.blacklist_reason } : {}),
      ...(blAt ? { blacklistedAt: blAt } : {}),
      ...(preferences ? { preferences } : {}),
      createdAt: c.created_at,
      updatedAt: c.updated_at
    };
  });

  const customerFavourites: Record<string, string[]> = {};
  for (const fav of rows.customer_favourites || []) {
    if (!fav?.customer_number || !fav?.product_id) continue;
    if (!customerFavourites[fav.customer_number]) customerFavourites[fav.customer_number] = [];
    customerFavourites[fav.customer_number].push(String(fav.product_id));
  }

  // Orders & order items & proofs
  const itemsByOrderLine = new Map<string, Map<number, any>>();
  for (const it of rows.order_items || []) {
    if (!it?.order_id) continue;
    const oid = String(it.order_id);
    const lineIdx = Number.isFinite(Number(it.line_index)) ? Number(it.line_index) : 0;
    let byLine = itemsByOrderLine.get(oid);
    if (!byLine) {
      byLine = new Map<number, any>();
      itemsByOrderLine.set(oid, byLine);
    }
    const existing = byLine.get(lineIdx);
    // Prefer deterministic 27-char SHA-1 id ('oi_' + 24 hex) over random 19-char UUID id if both exist at the same line_index
    if (!existing || String(it.id || '').length > String(existing.id || '').length) {
      byLine.set(lineIdx, it);
    }
  }
  const itemsByOrder = new Map<string, any[]>();
  for (const [oid, byLine] of itemsByOrderLine.entries()) {
    itemsByOrder.set(oid, [...byLine.values()]);
  }
  const orderProofs: Record<string, { at: string; by: string; image: string }> = {};
  const orders = [...(rows.orders || [])]
    .sort((a, b) => Date.parse(String(b.created_at || 0)) - Date.parse(String(a.created_at || 0)))
    .map((o) => {
      const items = (itemsByOrder.get(o.id) || [])
        .sort((a, b) => (Number(a.line_index) || 0) - (Number(b.line_index) || 0))
        .map((it) => ({
          productId: String(it.product_id),
          name: String(it.name || ''),
          imageUrl: String(it.image_url || ''),
          price: Number(it.price) || 0,
          quantity: Number(it.quantity) || 1,
          ...(it.selected_size != null ? { selectedSize: it.selected_size } : {}),
          ...(it.category != null ? { category: it.category } : {}),
          ...(it.combo_part_id != null ? { comboPartId: it.combo_part_id } : {}),
          ...(it.combo_part_name != null ? { comboPartName: it.combo_part_name } : {}),
          ...(it.token != null ? { token: it.token } : {}),
          ...(it.out_of_stock ? { outOfStock: true } : {}),
          ...(it.out_of_stock_at ? { outOfStockAt: it.out_of_stock_at } : {}),
          ...(it.restocked_at ? { restockedAt: it.restocked_at } : {})
        }));
      const trk = o.tracking && typeof o.tracking === 'object' ? { ...o.tracking } : null;
      let driverId = trk?.driverId ? String(trk.driverId) : '';
      let assignedDriverId = o.assigned_driver_id ? String(o.assigned_driver_id) : '';
      // Stage 2 backfill placed driverId into assigned_driver_id if out_for_delivery/completed
      if (!driverId && assignedDriverId && (o.status === 'out_for_delivery' || o.status === 'completed')) {
        driverId = assignedDriverId;
        assignedDriverId = '';
      }
      if (o.proof && typeof o.proof === 'object' && o.proof.image) {
        orderProofs[String(o.id)] = {
          at: String(o.proof.at || ''),
          by: String(o.proof.by || ''),
          image: String(o.proof.image)
        };
      }
      return {
        id: String(o.id),
        orderNumber: Number(o.order_number) || 1,
        customerNumber: String(o.customer_number || ''),
        customerName: String(o.customer_name || ''),
        phone: String(o.phone || ''),
        district: String(o.district || ''),
        municipality: String(o.municipality || ''),
        wardNo: String(o.ward_no || ''),
        ...(o.place != null ? { place: o.place } : {}),
        ...(o.pin ? { pin: o.pin } : {}),
        ...(o.subtotal_price != null ? { subtotalPrice: Number(o.subtotal_price) } : {}),
        ...(o.promo_code != null ? { promoCode: o.promo_code } : {}),
        ...(o.promo_discount ? { promoDiscount: Number(o.promo_discount) } : {}),
        ...(o.promo_free_delivery ? { promoFreeDelivery: true } : {}),
        ...(o.promo_usage_released ? { promoUsageReleased: true } : {}),
        totalPrice: Number(o.total_price) || 0,
        deliveryCharge: Number(o.delivery_charge) || 0,
        status: String(o.status || 'pending'),
        ...(o.order_token ? { orderToken: o.order_token } : {}),
        ...(o.assigned_rider ? { assignedRider: o.assigned_rider } : {}),
        ...(assignedDriverId ? { assignedDriverId } : {}),
        ...(driverId ? { driverId } : {}),
        ...(o.packing_at ? { packingAt: o.packing_at } : {}),
        ...(o.accepted_at ? { acceptedAt: o.accepted_at } : {}),
        ...(o.dispatched_at ? { dispatchedAt: o.dispatched_at } : {}),
        ...(o.delivered_at ? { deliveredAt: o.delivered_at } : {}),
        ...(o.completed_at ? { completedAt: o.completed_at } : {}),
        ...(o.cancelled_at ? { cancelledAt: o.cancelled_at } : {}),
        ...(o.rejected_at ? { rejectedAt: o.rejected_at } : {}),
        ...(o.reject_reason ? { rejectReason: o.reject_reason } : {}),
        ...(o.stock_hold ? { stockHold: o.stock_hold } : {}),
        ...(o.returned_at ? { returnedAt: o.returned_at } : {}),
        ...(Array.isArray(o.service_notes) && o.service_notes.length ? { serviceNotes: o.service_notes } : {}),
        ...(o.payment ? { payment: o.payment } : {}),
        ...(trk ? { tracking: trk } : {}),
        items,
        createdAt: o.created_at,
        updatedAt: o.updated_at
      };
    });

  const healedOrderIds = healCorruptedOrderItems(orders);
  if (healedOrderIds.length > 0) {
    const healedOrders = orders.filter((o) => healedOrderIds.includes(String(o.id)));
    void replaceOrderItemsInSupabase(healedOrders).catch((err) => {
      console.warn('[supabase] order_items self-heal cleanup warning:', sanitizeErr(err));
    });
  }

  const salesLedger = (rows.sales_ledger || []).map((l) => ({
    id: String(l.id),
    amount: Number(l.amount) || 0,
    at: l.at,
    items: Array.isArray(l.items) ? l.items : []
  }));

  const feedback = (rows.product_feedback || []).map((f) => ({
    id: String(f.id),
    productId: String(f.product_id),
    customerNumber: String(f.customer_number),
    name: String(f.name || 'Customer'),
    rating: Number(f.rating) || 5,
    comment: String(f.comment || ''),
    verified: Boolean(f.verified),
    ...(f.hidden ? { hidden: true } : {}),
    createdAt: f.created_at,
    ...(f.updated_at ? { updatedAt: f.updated_at } : {})
  }));

  const messages = [...(rows.customer_messages || [])]
    .sort((a, b) => Date.parse(String(a.created_at || 0)) - Date.parse(String(b.created_at || 0)))
    .map((m) => ({
      id: String(m.id),
      key: String(m.dedupe_key),
      customerNumber: String(m.customer_number),
      kind: m.kind,
      title: String(m.title || ''),
      text: String(m.text || ''),
      orderIds: Array.isArray(m.order_ids) ? m.order_ids : [],
      productCodes: Array.isArray(m.product_codes) ? m.product_codes : [],
      productIds: Array.isArray(m.product_ids) ? m.product_ids : [],
      createdAt: m.created_at,
      ...(m.read_at ? { readAt: m.read_at } : {})
    }));

  const chatMsgsByThread = new Map<string, any[]>();
  for (const cm of rows.direct_chat_messages || []) {
    if (!cm?.thread_id) continue;
    const arr = chatMsgsByThread.get(cm.thread_id) || [];
    arr.push(cm);
    chatMsgsByThread.set(cm.thread_id, arr);
  }
  const directChats = (rows.direct_chat_threads || []).map((t) => ({
    channel: t.channel === 'owner' ? 'owner' : 'manager',
    customerNumber: String(t.customer_number),
    customerName: String(t.customer_name || ''),
    customerPhone: String(t.customer_phone || ''),
    district: String(t.district || ''),
    orderNumbers: Array.isArray(t.order_numbers) ? t.order_numbers.map(Number) : [],
    lastMessageAt: t.last_message_at,
    expiresAt: t.expires_at,
    lastSender: t.last_sender,
    unreadForCustomer: Number(t.unread_for_customer) || 0,
    unreadForManager: Number(t.unread_for_manager) || 0,
    ...(t.customer_last_read_at ? { customerLastReadAt: t.customer_last_read_at } : {}),
    ...(t.staff_last_read_at ? { staffLastReadAt: t.staff_last_read_at } : {}),
    messages: (chatMsgsByThread.get(t.id) || [])
      .sort((a, b) => Date.parse(String(a.created_at || 0)) - Date.parse(String(b.created_at || 0)))
      .map((m) => ({
        id: String(m.id),
        senderRole: m.sender_role,
        senderLabel: String(m.sender_label || ''),
        text: String(m.text || ''),
        ...(m.order_number != null ? { orderNumber: Number(m.order_number) } : {}),
        createdAt: m.created_at,
        ...(m.read_at ? { readAt: m.read_at } : {})
      }))
  }));

  const reports = [...(rows.customer_reports || [])]
    .sort((a, b) => Date.parse(String(b.created_at || 0)) - Date.parse(String(a.created_at || 0)))
    .map((r) => ({
      id: String(r.id),
      text: String(r.text || ''),
      ...(r.by_customer_number ? { by: r.by_customer_number } : {}),
      createdAt: r.created_at
    }));

  // Auth & security
  const sessions = (rows.auth_sessions || [])
    .filter((s) => Number(s.expires_at) > nowMs)
    .map((s) => ({
      token: String(s.token),
      role: s.role,
      userId: String(s.user_id),
      ...(s.username ? { username: s.username } : {}),
      ...(s.customer_number ? { customerNumber: s.customer_number } : {}),
      createdAt: Number(s.created_at) || nowMs,
      expiresAt: Number(s.expires_at)
    }));

  const replacedTokens: Array<[string, number]> = [];
  const blacklistedTokens: Array<[string, { at: number; reason?: string }]> = [];
  for (const rs of rows.revoked_sessions || []) {
    if (!rs?.token || Number(rs.expires_at) <= nowMs) continue;
    if (rs.reason === 'replaced') {
      replacedTokens.push([String(rs.token), Number(rs.revoked_at) || nowMs]);
    } else if (rs.reason === 'blacklisted') {
      blacklistedTokens.push([String(rs.token), {
        at: Number(rs.revoked_at) || nowMs,
        ...(rs.blacklist_reason ? { reason: rs.blacklist_reason } : {})
      }]);
    }
  }

  const volatileParts: Record<string, unknown> = {};
  const specialState: HydratedSupabaseState['specialState'] = {
    appActivity: null,
    appNotes: null,
    custLastSpots: null,
    driverSecretHex: null,
    emailProvider: null
  };
  for (const vs of rows.volatile_security_state || []) {
    if (!vs?.namespace) continue;
    if (vs.namespace === '__app_order_activity') {
      if (Array.isArray(vs.payload)) specialState.appActivity = vs.payload;
    } else if (vs.namespace === '__app_order_notes') {
      if (vs.payload && typeof vs.payload === 'object' && !Array.isArray(vs.payload)) specialState.appNotes = vs.payload;
    } else if (vs.namespace === '__cust_last_spots') {
      if (vs.payload && typeof vs.payload === 'object' && !Array.isArray(vs.payload)) specialState.custLastSpots = vs.payload;
    } else if (vs.namespace === '__driver_secret') {
      if (vs.payload?.hex) specialState.driverSecretHex = String(vs.payload.hex);
    } else if (vs.namespace === '__email_provider') {
      if (vs.payload && typeof vs.payload === 'object') specialState.emailProvider = vs.payload;
    } else if (!String(vs.namespace).startsWith('__')) {
      volatileParts[String(vs.namespace)] = vs.payload;
    }
  }

  const knownDevices: { owner: any[]; manager: any[] } = { owner: [], manager: [] };
  for (const kd of rows.known_devices || []) {
    if (!kd?.fingerprint) continue;
    const roleKey = kd.role === 'owner' ? 'owner' : 'manager';
    knownDevices[roleKey].push({
      key: String(kd.fingerprint),
      firstSeen: kd.first_seen_at,
      lastSeen: kd.last_seen_at,
      label: String(kd.user_agent || ''),
      ip: String(kd.ip || '')
    });
  }

  const driverKeys = [...(rows.driver_keys || [])]
    .sort((a, b) => Date.parse(String(a.created_at || 0)) - Date.parse(String(b.created_at || 0)))
    .map((d) => ({
      id: String(d.id),
      name: String(d.name),
      phone: String(d.phone || ''),
      districts: Array.isArray(d.districts) ? d.districts : [],
      ...(d.province ? { province: d.province } : {}),
      codeMac: String(d.code_mac),
      ...(d.device_mac ? { deviceMac: d.device_mac } : {}),
      ...(d.device_name ? { deviceName: d.device_name } : {}),
      createdBy: String(d.created_by || 'manager'),
      createdAt: d.created_at,
      ...(d.expires_at ? { expiresAt: d.expires_at } : {}),
      ...(d.revoked_at ? { revokedAt: d.revoked_at } : {}),
      ...(d.first_login_at ? { firstLoginAt: d.first_login_at } : {}),
      ...(d.last_seen_at ? { lastSeenAt: d.last_seen_at } : {})
    }));

  const integrationTokens = (rows.integration_tokens || []).map((t) => ({
    id: String(t.id),
    name: String(t.name || ''),
    role: t.role === 'service' ? 'service' : 'owner',
    scope: String(t.scope || 'shop'),
    keyHash: String(t.key_hash),
    keyPrefix: String(t.prefix || ''),
    createdBy: String(t.created_by || 'owner'),
    createdAt: t.created_at,
    ...(t.expires_at ? { expiresAt: t.expires_at } : {}),
    ...(t.revoked_at ? { revokedAt: t.revoked_at } : {}),
    ...(t.last_used_at ? { lastUsedAt: t.last_used_at } : {}),
    ...(t.last_ip ? { lastIp: t.last_ip } : {})
  }));

  const trashItems = (rows.trash_items || []).map((t) => ({
    id: String(t.id),
    kind: t.kind,
    name: String(t.name || 'Item'),
    count: Number(t.count) || 1,
    deletedAt: t.deleted_at,
    deletedBy: String(t.deleted_by || 'owner'),
    state: t.state,
    ...(t.recovered_at ? { recoveredAt: t.recovered_at } : {}),
    ...(t.purged_at ? { purgedAt: t.purged_at } : {}),
    ...(t.payload !== undefined ? { payload: t.payload } : {})
  }));

  const emailJobs = (rows.email_queue || []).map((j) => ({
    id: String(j.id),
    key: String(j.dedupe_key || j.id),
    kind: String(j.kind || 'general'),
    to: String(j.to_addr || ''),
    subject: String(j.subject || ''),
    status: j.status === 'sent' || j.status === 'failed' ? j.status : 'pending',
    attempts: Number(j.attempts) || 0,
    maxAttempts: 6,
    nextAttemptAt: j.next_try_at ? Date.parse(String(j.next_try_at)) || nowMs : nowMs,
    createdAt: j.created_at,
    updatedAt: j.sent_at || j.created_at,
    ...(j.last_error ? { lastError: j.last_error } : {}),
    bodyText: j.body_text || '',
    bodyHtml: j.body_html || null
  }));

  const emailBounced: Array<[string, { at: string; reason: string }]> = (rows.email_bounces || [])
    .filter((b) => b?.to_addr)
    .map((b) => [String(b.to_addr).toLowerCase(), { at: b.at, reason: String(b.reason || '') }]);

  const emailTraces = [...(rows.email_traces || [])]
    .sort((a, b) => Date.parse(String(a.at || 0)) - Date.parse(String(b.at || 0)))
    .map((tr) => ({
      at: tr.at,
      kind: 'mail',
      ...(tr.purpose ? { purpose: tr.purpose } : {}),
      source: (tr.source === 'owner_profile' || tr.source === 'secrets' ? tr.source : 'none') as 'owner_profile' | 'secrets' | 'none',
      smtpUser: '(restored)',
      from: '(restored)',
      to: String(tr.to_addr || ''),
      host: '(restored)',
      port: 0,
      passLen: 0,
      passFp: '',
      configFp: '',
      outcome: (tr.ok ? 'sent' : 'failed') as 'sent' | 'failed',
      ...(tr.error ? { error: tr.error } : {})
    }));

  const subscriptions: Record<string, any[]> = {};
  for (const ps of rows.push_subscriptions || []) {
    if (!ps?.customer_number || !ps?.endpoint) continue;
    if (!subscriptions[ps.customer_number]) subscriptions[ps.customer_number] = [];
    subscriptions[ps.customer_number].push({
      endpoint: ps.endpoint,
      ...(ps.expiration_time != null ? { expirationTime: Number(ps.expiration_time) } : {}),
      keys: { p256dh: ps.p256dh || '', auth: ps.auth || '' },
      addedAt: ps.added_at,
      ...(ps.user_agent ? { userAgent: ps.user_agent } : {})
    });
  }
  const pushedMilestones: Record<string, any> = {};
  for (const pm of rows.push_order_milestones || []) {
    if (!pm?.order_id) continue;
    pushedMilestones[pm.order_id] = {
      ...(pm.dispatched ? { dispatched: true } : {}),
      ...(pm.completed ? { completed: true } : {}),
      ...(pm.dispatched_at ? { dispatchedAt: pm.dispatched_at } : {}),
      ...(pm.completed_at ? { completedAt: pm.completed_at } : {})
    };
  }
  const vRow = (rows.vapid_keys || [])[0];
  const vapidKeys = vRow?.public_key && vRow?.private_key
    ? { publicKey: String(vRow.public_key), privateKey: String(vRow.private_key) }
    : null;

  const chatReplyEntries: any[] = [];
  for (const cr of rows.chat_reply_cache || []) {
    if (!cr?.cache_key) continue;
    try {
      const parsed = JSON.parse(String(cr.reply || '{}'));
      chatReplyEntries.push({
        key: String(cr.cache_key),
        kind: parsed.kind === 'faq' ? 'faq' : 'catalog',
        fp: String(cr.question_norm || ''),
        reply: String(parsed.reply || ''),
        cards: Array.isArray(parsed.cards) ? parsed.cards : [],
        hits: Number(cr.hit_count) || 0,
        createdAt: parsed.createdAt || cr.expires_at || cr.updated_at,
        lastHitAt: parsed.lastHitAt || cr.updated_at
      });
    } catch { /* skip malformed cache row */ }
  }

  return {
    hasLiveStore,
    shared: {
      groups,
      settings,
      orders,
      customers,
      messages,
      directChats,
      salesLedger,
      feedback,
      reports,
      blacklistedPhones,
      blacklistedEmails,
      promos,
      gv: Number(stRow.gv) || 0,
      sv: Number(stRow.sv) || 0,
      ov: Number(stRow.ov) || 0,
      mv: Number(stRow.mv) || 0,
      cv: Number(stRow.cv) || 0,
      pv: Number(stRow.pv) || 0
    },
    credentials: credRow ? {
      ownerId: credRow.owner_id || 'owner',
      ownerPasswordHash: credRow.owner_password_hash || '',
      serviceId: credRow.service_id || 'manager',
      servicePasskeyHash: credRow.service_passkey_hash || '',
      recoveryEmail: credRow.recovery_email || '',
      recoveryPhone: credRow.recovery_phone || '',
      mailUser: credRow.mail_user || '',
      mailAppPassword: decryptSecretAtRest(credRow.mail_app_password || ''),
      envFp: credRow.env_fp || {},
      isOwnerConfigured: Boolean(credRow.is_owner_configured)
    } : null,
    rolePermissions,
    customerFavourites,
    customerProfilePhotos,
    sessions,
    replacedTokens,
    blacklistedTokens,
    volatileParts,
    specialState,
    knownDevices,
    driverKeys,
    integrationTokens,
    orderProofs,
    trashItems,
    emailQueue: {
      jobs: emailJobs,
      bounced: emailBounced,
      traces: emailTraces,
      provider: specialState.emailProvider
    },
    pushStore: { subscriptions, pushedMilestones },
    vapidKeys,
    chatReplyEntries
  };
}

const HIGH_GROWTH_HYDRATE_OPTIONS: Record<string, { orderColumn: string; ascending: boolean; maxRows: number }> = {
  sales_ledger: { orderColumn: 'at', ascending: false, maxRows: 5000 },
  customer_messages: { orderColumn: 'created_at', ascending: false, maxRows: 5000 },
  email_traces: { orderColumn: 'at', ascending: false, maxRows: 1000 }
};

/** Loads complete runtime state from Supabase PostgreSQL. */
export async function hydrateAllFromSupabase(): Promise<HydratedSupabaseState> {
  const sb = requireSupabaseAdmin();
  const tables = [
    'store_settings', 'staff_credentials', 'role_permissions',
    'product_groups', 'products', 'product_images', 'product_sizes', 'product_combo_parts',
    'sales_campaigns', 'promo_codes', 'promo_redemptions',
    'customers', 'blacklisted_identities', 'customer_favourites',
    'auth_sessions', 'revoked_sessions', 'volatile_security_state', 'known_devices', 'driver_keys', 'integration_tokens',
    'orders', 'order_items', 'sales_ledger',
    'product_feedback', 'customer_messages', 'push_subscriptions', 'push_order_milestones', 'vapid_keys',
    'direct_chat_threads', 'direct_chat_messages', 'customer_reports',
    'trash_items', 'email_queue', 'email_bounces', 'email_traces', 'chat_reply_cache'
  ] as const;

  const [entries, seqRes] = await Promise.all([
    Promise.all(
      tables.map(async (t) => [t, await fetchAllRows(t, '*', HIGH_GROWTH_HYDRATE_OPTIONS[t])] as const)
    ),
    (async () => {
      try {
        return await sb.rpc('rpc_sync_runtime_seqs', { p_min_order: 0, p_min_ov: 0, p_min_pv: 0 });
      } catch {
        return { data: null, error: null };
      }
    })()
  ]);
  const snapshot: Partial<SupabaseTableSnapshot> = {};
  for (const [k, v] of entries) {
    (snapshot as any)[k] = v;
  }
  const state = reconstructStateFromRows(snapshot);
  primeCatalogSyncFingerprints(state.shared.groups);
  const seqOv = Number((seqRes as any)?.data?.ov) || 0;
  const seqPv = Number((seqRes as any)?.data?.pv) || 0;
  if (seqOv > state.shared.ov) state.shared.ov = seqOv;
  if (seqPv > state.shared.pv) state.shared.pv = seqPv;
  return state;
}

/** Lightweight 1-row lookup of the live catalog version stored in Supabase. */
export async function fetchRemoteCatalogVersion(): Promise<number | null> {
  if (!isSupabaseConfigured()) return null;
  const sb = requireSupabaseAdmin();
  const { data, error } = await sb.from('store_settings').select('gv').eq('id', 1).maybeSingle();
  if (error || !data) return null;
  const gv = Number((data as any).gv);
  return Number.isFinite(gv) && gv >= 0 ? gv : null;
}

/** Fetches only the live catalog tables + gv from Supabase and primes delta sync fingerprints. */
export async function fetchLiveCatalogFromSupabase(): Promise<{ groups: any[]; gv: number | null }> {
  const sb = requireSupabaseAdmin();
  const [stRes, product_groups, products, product_images, product_sizes, product_combo_parts] = await Promise.all([
    sb.from('store_settings').select('gv').eq('id', 1).maybeSingle(),
    fetchAllRows('product_groups'),
    fetchAllRows('products'),
    fetchAllRows('product_images'),
    fetchAllRows('product_sizes'),
    fetchAllRows('product_combo_parts')
  ]);
  if (stRes?.error) {
    throw new Error(`store_settings gv read failed: ${sanitizeErr(stRes.error)}`);
  }
  const reconstructed = reconstructStateFromRows({
    product_groups,
    products,
    product_images,
    product_sizes,
    product_combo_parts
  });
  const groups = Array.isArray(reconstructed.shared?.groups) ? reconstructed.shared.groups : [];
  const rawGv = Number((stRes?.data as any)?.gv);
  const gv = Number.isFinite(rawGv) && rawGv >= 0 ? rawGv : null;
  primeCatalogSyncFingerprints(groups);
  return { groups, gv };
}

// ---------------------------------------------------------------------------
// Settings, Categories, Credentials & RBAC Writes
// ---------------------------------------------------------------------------
function extractExtraSettings(settings: any): Record<string, any> {
  const known = new Set([
    'shopName', 'shopNameColor', 'location', 'logoUrl', 'homeBannerUrl', 'curvedTitle', 'theme',
    'phone', 'whatsapp', 'email', 'emailBeforeRepair', 'tiktokFb', 'facebookUrl', 'instagramUrl', 'tiktokUrl',
    'deliveryFee', 'deliveryInfo', 'returnPolicy', 'privacyNotice', 'defaultDeliveryPhone', 'deliveryDriverPhones',
    'isOwnerConfigured', 'cardBgColor', 'cardOrderButtonColor', 'cardOrderButtonText', 'cardButtonTextColor',
    'cardPriceColor', 'cardTextColor', 'discountPercent', 'isDiscountActive', 'homeTheme', 'categorySale',
    'customCategories', 'removedCategoryIds', 'removeAnimation', 'removedAnimations',
    'disabledAnimationClasses', 'categoryTree',
    'ownerPasswordHash', 'servicePasskeyHash', 'ownerPassword', 'servicePasskey', 'mailAppPassword'
  ]);
  const extra: Record<string, any> = {};
  for (const [k, v] of Object.entries(settings || {})) {
    if (!known.has(k) && v !== undefined) extra[k] = v;
  }
  return extra;
}

export async function saveSettingsAndVersionsToSupabase(
  shared: any,
  opts: { rolePermissions?: Record<string, any> | null } = {}
): Promise<{ ok: boolean; skipped?: boolean }> {
  if (!isSupabaseConfigured()) return { ok: true, skipped: true };
  const sb = requireSupabaseAdmin();
  const st = shared.settings && typeof shared.settings === 'object' ? shared.settings : null;
  const nowIso = new Date().toISOString();

  // Safety guard: never overwrite owner-configured store_settings with an empty settings object
  if (!st || Object.keys(st).length === 0) {
    const { data: existingRow } = await sb.from('store_settings').select('id, gv, sv, ov, mv, cv, pv').eq('id', 1).maybeSingle();
    if (existingRow) {
      const { error: verOnlyErr } = await sb
        .from('store_settings')
        .update({
          gv: Math.max(Number(existingRow.gv) || 0, cleanInt(shared.gv, 0)),
          sv: Math.max(Number(existingRow.sv) || 0, cleanInt(shared.sv, 0)),
          ov: Math.max(Number(existingRow.ov) || 0, cleanInt(shared.ov, 0)),
          mv: Math.max(Number(existingRow.mv) || 0, cleanInt(shared.mv, 0)),
          cv: Math.max(Number(existingRow.cv) || 0, cleanInt(shared.cv, 0)),
          pv: Math.max(Number(existingRow.pv) || 0, cleanInt(shared.pv, 0)),
          updated_at: nowIso
        })
        .eq('id', 1);
      if (verOnlyErr) throw new Error(`store_settings version update failed: ${sanitizeErr(verOnlyErr)}`);
      return { ok: true, skipped: true };
    }
    return { ok: true, skipped: true };
  }

  const row = {
    id: 1,
    gv: cleanInt(shared.gv, 0),
    sv: cleanInt(shared.sv, 0),
    ov: cleanInt(shared.ov, 0),
    mv: cleanInt(shared.mv, 0),
    cv: cleanInt(shared.cv, 0),
    pv: cleanInt(shared.pv, 0),
    shop_name: String(st.shopName || SHOP.appName),
    shop_name_color: String(st.shopNameColor || '#ffffff'),
    location: String(st.location || 'Kathmandu, Nepal'),
    logo_url: st.logoUrl ? String(st.logoUrl) : null,
    home_banner_url: st.homeBannerUrl ? String(st.homeBannerUrl) : null,
    curved_title: Boolean(st.curvedTitle),
    theme: st.theme === 'dark' ? 'dark' : 'light',
    phone: String(st.phone || ''),
    whatsapp: String(st.whatsapp || ''),
    email: String(st.email || ''),
    email_before_repair: st.emailBeforeRepair ? String(st.emailBeforeRepair) : null,
    tiktok_fb: String(st.tiktokFb || ''),
    facebook_url: st.facebookUrl ? String(st.facebookUrl) : null,
    instagram_url: st.instagramUrl ? String(st.instagramUrl) : null,
    tiktok_url: st.tiktokUrl ? String(st.tiktokUrl) : null,
    delivery_fee: Math.max(0, Math.min(10000, cleanInt(st.deliveryFee, 100))),
    delivery_info: st.deliveryInfo ? String(st.deliveryInfo) : null,
    return_policy: st.returnPolicy ? String(st.returnPolicy) : null,
    privacy_notice: st.privacyNotice ? String(st.privacyNotice) : null,
    default_delivery_phone: st.defaultDeliveryPhone ? String(st.defaultDeliveryPhone) : null,
    delivery_driver_phones: Array.isArray(st.deliveryDriverPhones) ? st.deliveryDriverPhones.map(String) : [],
    is_owner_configured: Boolean(st.isOwnerConfigured),
    card_bg_color: st.cardBgColor ? String(st.cardBgColor) : null,
    card_order_button_color: st.cardOrderButtonColor ? String(st.cardOrderButtonColor) : null,
    card_order_button_text: st.cardOrderButtonText ? String(st.cardOrderButtonText) : null,
    card_button_text_color: st.cardButtonTextColor ? String(st.cardButtonTextColor) : null,
    card_price_color: st.cardPriceColor ? String(st.cardPriceColor) : null,
    card_text_color: st.cardTextColor ? String(st.cardTextColor) : null,
    discount_percent: Number(st.discountPercent) || 0,
    is_discount_active: Boolean(st.isDiscountActive),
    home_theme: st.homeTheme ? String(st.homeTheme) : null,
    category_sale: st.categorySale || null,
    custom_categories: Array.isArray(st.customCategories) ? st.customCategories : [],
    removed_category_ids: Array.isArray(st.removedCategoryIds) ? st.removedCategoryIds.map(String) : [],
    remove_animation: Boolean(st.removeAnimation),
    removed_animations: st.removedAnimations && typeof st.removedAnimations === 'object' ? st.removedAnimations : {},
    disabled_animation_classes: st.disabledAnimationClasses && typeof st.disabledAnimationClasses === 'object' ? st.disabledAnimationClasses : {},
    category_tree: Array.isArray(st.categoryTree) ? st.categoryTree : [],
    extra: extractExtraSettings(st),
    updated_at: nowIso
  };

  const { error: stErr } = await sb.from('store_settings').upsert(row, { onConflict: 'id' });
  if (stErr) throw new Error(`store_settings upsert failed: ${sanitizeErr(stErr)}`);

  // Keep sales_campaigns synced
  const campaigns: any[] = [
    {
      id: 'store_discount_default',
      kind: 'store_discount',
      active: Boolean(st.isDiscountActive),
      all_categories: true,
      category_ids: [],
      sale_price: 0,
      discount_percent: Number(st.discountPercent) || 0,
      timer_value: null,
      timer_unit: null,
      ends_at: null,
      theme_id: null,
      updated_at: nowIso
    }
  ];
  if (st.categorySale && typeof st.categorySale === 'object') {
    const cs = st.categorySale;
    campaigns.push({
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
  await upsertBatches('sales_campaigns', campaigns, 'id');

  // Keep categories & subcategories synced
  const catTree = Array.isArray(st.categoryTree) ? st.categoryTree : [];
  const customCats = Array.isArray(st.customCategories) ? st.customCategories : [];
  const customSet = new Set(customCats.map((c: any) => String(c?.id || '')));
  const removedSet = new Set((Array.isArray(st.removedCategoryIds) ? st.removedCategoryIds : []).map(String));

  const catRows: any[] = [];
  const subRows: any[] = [];
  const seenCat = new Set<string>();
  const seenSub = new Set<string>();

  catTree.forEach((c: any, idx: number) => {
    const cid = String(c?.id || '').trim();
    if (!cid || seenCat.has(cid)) return;
    seenCat.add(cid);
    catRows.push({
      id: cid,
      sort_order: idx,
      male_label: String(c.maleLabel || c.label || ''),
      female_label: String(c.femaleLabel || c.label || ''),
      male_icon: String(c.maleIcon || c.icon || ''),
      female_icon: String(c.femaleIcon || c.icon || ''),
      is_custom: customSet.has(cid),
      hidden: Boolean(c.hidden),
      removed: removedSet.has(cid),
      raw_meta: c,
      updated_at: nowIso
    });
    if (Array.isArray(c.subcategories)) {
      c.subcategories.forEach((sc: any, sIdx: number) => {
        const sid = String(sc?.id || `${cid}::${sc?.name || sIdx}`);
        if (seenSub.has(sid)) return;
        seenSub.add(sid);
        subRows.push({
          id: sid,
          category_id: cid,
          sort_order: sIdx,
          male_label: String(sc.maleLabel || sc.label || sc.name || ''),
          female_label: String(sc.femaleLabel || sc.label || sc.name || ''),
          icon: String(sc.icon || ''),
          hidden: Boolean(sc.hidden),
          raw_meta: sc
        });
      });
    }
  });
  for (const c of customCats) {
    const cid = String(c?.id || '').trim();
    if (!cid || seenCat.has(cid)) continue;
    seenCat.add(cid);
    catRows.push({
      id: cid,
      sort_order: catRows.length,
      male_label: String(c.maleLabel || c.label || ''),
      female_label: String(c.femaleLabel || c.label || ''),
      male_icon: String(c.maleIcon || c.icon || ''),
      female_icon: String(c.femaleIcon || c.icon || ''),
      is_custom: true,
      hidden: Boolean(c.hidden),
      removed: removedSet.has(cid),
      raw_meta: c,
      updated_at: nowIso
    });
  }
  await upsertBatches('categories', catRows, 'id');
  await upsertBatches('subcategories', subRows, 'id');

  if (opts.rolePermissions && typeof opts.rolePermissions === 'object') {
    const rpRows = ['owner', 'service', 'customer', 'driver']
      .filter((r) => opts.rolePermissions![r] !== undefined)
      .map((role) => ({ role, permissions: opts.rolePermissions![role] || {}, updated_at: nowIso }));
    await upsertBatches('role_permissions', rpRows, 'role');
  }

  try {
    await sb.rpc('rpc_sync_runtime_seqs', {
      p_min_order: 0,
      p_min_ov: cleanInt(shared.ov, 0),
      p_min_pv: cleanInt(shared.pv, 0)
    });
  } catch { /* 003 migration optional */ }

  return { ok: true };
}

export async function saveCredentialsToSupabase(cred: any): Promise<{ ok: boolean; skipped?: boolean }> {
  if (!isSupabaseConfigured()) return { ok: true, skipped: true };
  const sb = requireSupabaseAdmin();
  const row = {
    id: 1,
    owner_id: String(cred.ownerId || 'owner'),
    owner_password_hash: String(cred.ownerPasswordHash || ''),
    service_id: String(cred.serviceId || 'manager'),
    service_passkey_hash: String(cred.servicePasskeyHash || ''),
    recovery_email: String(cred.recoveryEmail || ''),
    recovery_phone: String(cred.recoveryPhone || ''),
    mail_user: String(cred.mailUser || ''),
    mail_app_password: cred.mailAppPassword ? encryptSecretAtRest(String(cred.mailAppPassword)) : '',
    env_fp: cred.envFp || {},
    is_owner_configured: Boolean(cred.isOwnerConfigured || cred.ownerPasswordHash),
    updated_at: new Date().toISOString()
  };
  const { error } = await sb.from('staff_credentials').upsert(row, { onConflict: 'id' });
  if (error) throw new Error(`staff_credentials upsert failed: ${sanitizeErr(error)}`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Catalog Sync (groups, products, images, sizes, combo parts) with Delta Fingerprinting
// ---------------------------------------------------------------------------
const lastSyncedGroupFp = new Map<string, string>();
const lastSyncedProductFp = new Map<string, string>();
let catalogSyncQueue: Promise<unknown> = Promise.resolve();

export function invalidateCatalogSyncFingerprints(): void {
  lastSyncedGroupFp.clear();
  lastSyncedProductFp.clear();
}

function computeGroupFp(g: any, gIdx: number): string {
  return sha1(
    JSON.stringify({
      id: String(g?.id || ''),
      name: String(g?.name || 'Unnamed Group'),
      category: String(g?.category || 'uncategorized'),
      subcategory: g?.subcategory ? String(g.subcategory) : null,
      gender: g?.gender === 'men' || g?.gender === 'women' ? g.gender : 'unisex',
      default_price: Math.max(0, cleanInt(g?.defaultPrice, 0)),
      sort_order: gIdx
    })
  );
}

function computeProductFp(it: any, gid: string, itIdx: number, gCat: string): string {
  return sha1(
    JSON.stringify({
      id: String(it?.id || ''),
      group_id: gid,
      name: String(it?.name || 'Unnamed Product'),
      price: Math.max(0, cleanInt(it?.price, 0)),
      image_url: String(it?.imageUrl || (Array.isArray(it?.images) && it.images[0]) || ''),
      images: Array.isArray(it?.images) ? it.images : [],
      backImages: Array.isArray(it?.backImages) ? it.backImages : [],
      extraAngles: Array.isArray(it?.extraAngles) ? it.extraAngles : [],
      category: String(it?.category || gCat || 'uncategorized'),
      subcategory: it?.subcategory ? String(it.subcategory) : null,
      gender: it?.gender === 'men' || it?.gender === 'women' ? it.gender : 'unisex',
      needs_gender_review: Boolean(it?.needsGenderReview),
      description: it?.description ? String(it.description) : null,
      size_chart: it?.sizeChart ? String(it.sizeChart) : null,
      token: it?.token ? String(it.token) : null,
      code: it?.code ? String(it.code) : null,
      slug: it?.slug ? String(it.slug) : null,
      slug_source_name: it?.slugSourceName ? String(it.slugSourceName) : null,
      slug_history: Array.isArray(it?.slugHistory) ? it.slugHistory.map(String) : [],
      oos_count: Math.max(0, cleanInt(it?.oosCount, 0)),
      is_out_of_stock: Boolean(it?.isOutOfStock),
      stock_qty: typeof it?.stockQty === 'number' && Number.isFinite(it.stockQty) ? Math.max(0, Math.round(it.stockQty)) : null,
      sides: Boolean(it?.sides),
      sort_order: itIdx,
      availableSizes: Array.isArray(it?.availableSizes) ? it.availableSizes : [],
      comboParts: Array.isArray(it?.comboParts) ? it.comboParts : []
    })
  );
}

export function primeCatalogSyncFingerprints(groups: any[]): void {
  lastSyncedGroupFp.clear();
  lastSyncedProductFp.clear();
  const seenGroupIds = new Set<string>();
  const seenProdIds = new Set<string>();
  (Array.isArray(groups) ? groups : []).forEach((g: any, gIdx: number) => {
    const gid = String(g?.id || '').trim();
    if (!gid) return;
    if (!seenGroupIds.has(gid)) {
      seenGroupIds.add(gid);
      lastSyncedGroupFp.set(gid, computeGroupFp(g, gIdx));
    }
    (Array.isArray(g.items) ? g.items : []).forEach((it: any, itIdx: number) => {
      const pid = String(it?.id || '').trim();
      if (!pid || seenProdIds.has(pid)) return;
      seenProdIds.add(pid);
      lastSyncedProductFp.set(pid, computeProductFp(it, gid, itIdx, String(g.category || 'uncategorized')));
    });
  });
}

async function runCatalogSyncToSupabase(
  groups: any[],
  gv?: number,
  opts?: { forceFull?: boolean }
): Promise<{ ok: boolean; skipped?: boolean; delta?: boolean }> {
  if (!isSupabaseConfigured()) return { ok: true, skipped: true };
  const nowIso = new Date().toISOString();
  const sb = requireSupabaseAdmin();

  const useDelta = !opts?.forceFull && lastSyncedGroupFp.size > 0;
  const existingGroupIds = useDelta
    ? Array.from(lastSyncedGroupFp.keys())
    : (await fetchAllRows('product_groups', 'id')).map((r: any) => String(r.id));
  const existingProductIds = useDelta
    ? Array.from(lastSyncedProductFp.keys())
    : (await fetchAllRows('products', 'id')).map((r: any) => String(r.id));

  const allGroupRowsById = new Map<string, any>();
  const dirtyGroupIds = new Set<string>();
  const productRows: any[] = [];
  const imageRows: any[] = [];
  const sizeRows: any[] = [];
  const comboPartRows: any[] = [];

  const desiredGroupIds = new Set<string>();
  const desiredProductIds = new Set<string>();
  const changedProductIds = new Set<string>();
  const referencedGroupIds = new Set<string>();
  const nextGroupFp = new Map<string, string>();
  const nextProductFp = new Map<string, string>();
  const seenProdIds = new Set<string>();

  (Array.isArray(groups) ? groups : []).forEach((g: any, gIdx: number) => {
    const gid = String(g?.id || '').trim();
    if (!gid) return;
    desiredGroupIds.add(gid);
    if (!allGroupRowsById.has(gid)) {
      const gFp = computeGroupFp(g, gIdx);
      nextGroupFp.set(gid, gFp);
      allGroupRowsById.set(gid, {
        id: gid,
        name: String(g.name || 'Unnamed Group'),
        category: String(g.category || 'uncategorized'),
        subcategory: g.subcategory ? String(g.subcategory) : null,
        gender: g.gender === 'men' || g.gender === 'women' ? g.gender : 'unisex',
        default_price: Math.max(0, cleanInt(g.defaultPrice, 0)),
        sort_order: gIdx,
        created_at: toIso(g.createdAt, nowIso),
        updated_at: toIso(g.updatedAt, nowIso)
      });
      if (!useDelta || lastSyncedGroupFp.get(gid) !== gFp) {
        dirtyGroupIds.add(gid);
      }
    }

    (Array.isArray(g.items) ? g.items : []).forEach((it: any, itIdx: number) => {
      const pid = String(it?.id || '').trim();
      if (!pid || seenProdIds.has(pid)) return;
      seenProdIds.add(pid);
      desiredProductIds.add(pid);
      const pFp = computeProductFp(it, gid, itIdx, String(g.category || 'uncategorized'));
      nextProductFp.set(pid, pFp);

      if (useDelta && lastSyncedProductFp.get(pid) === pFp) {
        return;
      }
      changedProductIds.add(pid);
      referencedGroupIds.add(gid);

      productRows.push({
        id: pid,
        group_id: gid,
        name: String(it.name || 'Unnamed Product'),
        price: Math.max(0, cleanInt(it.price, 0)),
        image_url: String(it.imageUrl || (Array.isArray(it.images) && it.images[0]) || ''),
        category: String(it.category || g.category || 'uncategorized'),
        subcategory: it.subcategory ? String(it.subcategory) : null,
        gender: it.gender === 'men' || it.gender === 'women' ? it.gender : 'unisex',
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
        stock_qty: typeof it.stockQty === 'number' && Number.isFinite(it.stockQty) ? Math.max(0, Math.round(it.stockQty)) : null,
        sides: Boolean(it.sides),
        sort_order: itIdx,
        created_at: toIso(it.createdAt, nowIso),
        updated_at: toIso(it.updatedAt, nowIso)
      });

      const addImg = (kind: 'front' | 'back' | 'extra_angle', slotIndex: number, angleIndex: number, urlRaw: unknown) => {
        const u = typeof urlRaw === 'string' ? urlRaw.trim() : '';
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
          created_at: toIso(it.createdAt, nowIso)
        });
      };
      const fronts: string[] = Array.isArray(it.images) && it.images.length ? it.images : (it.imageUrl ? [it.imageUrl] : []);
      fronts.forEach((u, idx) => addImg('front', idx, 0, u));
      if (Array.isArray(it.backImages)) it.backImages.forEach((u: unknown, idx: number) => addImg('back', idx, 0, u));
      if (Array.isArray(it.extraAngles)) {
        it.extraAngles.forEach((angles: unknown, sIdx: number) => {
          if (Array.isArray(angles)) angles.forEach((u: unknown, aIdx: number) => addImg('extra_angle', sIdx, aIdx, u));
        });
      }

      const seenSizes = new Set<string>();
      (Array.isArray(it.availableSizes) ? it.availableSizes : []).forEach((sz: unknown, sIdx: number) => {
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

      const seenParts = new Set<string>();
      (Array.isArray(it.comboParts) ? it.comboParts : []).forEach((cp: any, cpIdx: number) => {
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
    });
  });

  // Always include every parent group referenced by an upserted product so products_group_id_fkey can never fail
  // even if delta fingerprints drifted or a group row was removed out-of-band.
  const groupRowsToUpsert: any[] = [];
  for (const [gid, row] of allGroupRowsById.entries()) {
    if (!useDelta || dirtyGroupIds.has(gid) || referencedGroupIds.has(gid)) {
      groupRowsToUpsert.push(row);
    }
  }

  const removedProducts = existingProductIds.filter((id) => !desiredProductIds.has(id));
  const removedGroups = existingGroupIds.filter((id) => !desiredGroupIds.has(id));

  try {
    // 1. Delete removed products first (releases unique code/slug/token slots without touching parent groups)
    await deleteByIds('products', 'id', removedProducts);

    // 2. Upsert all changed & product-referenced parent groups BEFORE upserting products
    await upsertBatches('product_groups', groupRowsToUpsert, 'id');

    // 3. Upsert products (every parent group_id is guaranteed to exist in product_groups)
    await upsertBatches('products', productRows, 'id');

    if (changedProductIds.size > 0) {
      const changedProdList = Array.from(changedProductIds);
      const fetchChildRowsForChanged = async (table: string, selectCols: string): Promise<any[]> => {
        if (!useDelta) return fetchAllRows(table, selectCols);
        const out: any[] = [];
        for (let i = 0; i < changedProdList.length; i += 200) {
          const chunk = changedProdList.slice(i, i + 200);
          const { data, error } = await sb.from(table).select(selectCols).in('product_id', chunk);
          if (error) throw new Error(`${table} delta query failed: ${sanitizeErr(error)}`);
          if (data?.length) out.push(...data);
        }
        return out;
      };

      const keepImgIds = new Set(imageRows.map((r) => r.id));
      const existingImgRows = await fetchChildRowsForChanged('product_images', 'id,product_id');
      const staleImgIds = existingImgRows
        .filter((r: any) => changedProductIds.has(String(r.product_id)) && !keepImgIds.has(String(r.id)))
        .map((r: any) => String(r.id));
      await deleteByIds('product_images', 'id', staleImgIds);

      const keepSizeIds = new Set(sizeRows.map((r) => r.id));
      const existingSizeRows = await fetchChildRowsForChanged('product_sizes', 'id,product_id');
      const staleSizeIds = existingSizeRows
        .filter((r: any) => changedProductIds.has(String(r.product_id)) && !keepSizeIds.has(String(r.id)))
        .map((r: any) => String(r.id));
      await deleteByIds('product_sizes', 'id', staleSizeIds);

      const existingPartRows = await fetchChildRowsForChanged('product_combo_parts', 'id,product_id');
      const keepPartKeys = new Set(comboPartRows.map((r) => `${r.product_id}|${r.id}`));
      for (const r of existingPartRows) {
        if (changedProductIds.has(String(r.product_id)) && !keepPartKeys.has(`${r.product_id}|${r.id}`)) {
          await sb.from('product_combo_parts').delete().eq('product_id', r.product_id).eq('id', r.id);
        }
      }
    }

    await upsertBatches('product_images', imageRows, 'id');
    await upsertBatches('product_sizes', sizeRows, 'id');
    await upsertBatches('product_combo_parts', comboPartRows, 'product_id,id');

    // 4. Delete removed groups LAST (after surviving/moved products are already re-parented, preventing unintended CASCADE deletes)
    await deleteByIds('product_groups', 'id', removedGroups);

    if (gv !== undefined) {
      const { error } = await sb.from('store_settings').update({ gv: cleanInt(gv, 0), updated_at: nowIso }).eq('id', 1);
      if (error) throw new Error(`store_settings gv update failed: ${sanitizeErr(error)}`);
    }

    lastSyncedGroupFp.clear();
    for (const [k, v] of nextGroupFp.entries()) lastSyncedGroupFp.set(k, v);
    lastSyncedProductFp.clear();
    for (const [k, v] of nextProductFp.entries()) lastSyncedProductFp.set(k, v);

    return { ok: true, delta: useDelta };
  } catch (err) {
    // Never leave in-memory delta fingerprints out of sync with PostgreSQL after a failed/partial sync
    invalidateCatalogSyncFingerprints();
    if (useDelta && /products_group_id_fkey|foreign key constraint/i.test(String((err as any)?.message || err))) {
      return runCatalogSyncToSupabase(groups, gv, { forceFull: true });
    }
    throw err;
  }
}

export function syncCatalogToSupabase(
  groups: any[],
  gv?: number,
  opts?: { forceFull?: boolean }
): Promise<{ ok: boolean; skipped?: boolean; delta?: boolean }> {
  const run = catalogSyncQueue.then(
    () => runCatalogSyncToSupabase(groups, gv, opts),
    () => runCatalogSyncToSupabase(groups, gv, opts)
  );
  catalogSyncQueue = run.then(() => undefined, () => undefined);
  return run;
}

export function deleteProductGroupsInSupabase(ids: string[]): Promise<void> {
  const cleanIds = (Array.isArray(ids) ? ids : []).map((id) => String(id || '').trim()).filter(Boolean);
  if (!cleanIds.length || !isSupabaseConfigured()) return Promise.resolve();
  const run = catalogSyncQueue.then(
    async () => {
      invalidateCatalogSyncFingerprints();
      await deleteByIds('product_groups', 'id', cleanIds);
    },
    async () => {
      invalidateCatalogSyncFingerprints();
      await deleteByIds('product_groups', 'id', cleanIds);
    }
  );
  catalogSyncQueue = run.then(() => undefined, () => undefined);
  return run;
}

export async function setProductStockInSupabase(
  productId: string,
  outOfStock: boolean,
  oosCount?: number,
  gv?: number,
  stockQty?: number | null
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = requireSupabaseAdmin();
  const patch: any = { is_out_of_stock: Boolean(outOfStock), updated_at: new Date().toISOString() };
  if (oosCount !== undefined) patch.oos_count = Math.max(0, cleanInt(oosCount, 0));
  if (stockQty !== undefined) patch.stock_qty = stockQty === null ? null : Math.max(0, cleanInt(stockQty, 0));
  const { error } = await sb.from('products').update(patch).eq('id', productId);
  if (error) throw new Error(`products stock update failed: ${sanitizeErr(error)}`);
  lastSyncedProductFp.delete(String(productId));
  if (gv !== undefined) {
    await sb.from('store_settings').update({ gv: cleanInt(gv, 0), updated_at: new Date().toISOString() }).eq('id', 1);
  }
}

// Order RPCs & writers are re-exported from ./repo/ordersAndCustomersRepo.ts


export async function refreshOrdersAndPromosFromSupabase(shared: any): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = requireSupabaseAdmin();
  const [stRows, orderRows, orderItemRows, promoRows, redemptionRows, seqRes] = await Promise.all([
    fetchAllRows('store_settings'),
    fetchAllRows('orders'),
    fetchAllRows('order_items'),
    fetchAllRows('promo_codes'),
    fetchAllRows('promo_redemptions'),
    (async () => {
      try {
        return await sb.rpc('rpc_sync_runtime_seqs', { p_min_order: 0, p_min_ov: 0, p_min_pv: 0 });
      } catch {
        return { data: null, error: null };
      }
    })()
  ]);
  const st = stRows[0];
  const seqOv = Number((seqRes as any)?.data?.ov) || 0;
  const seqPv = Number((seqRes as any)?.data?.pv) || 0;
  if (st) {
    shared.gv = Math.max(Number(st.gv) || 0, Number(shared.gv) || 0);
    shared.ov = Math.max(Number(st.ov) || 0, seqOv, Number(shared.ov) || 0);
    shared.pv = Math.max(Number(st.pv) || 0, seqPv, Number(shared.pv) || 0);
  } else {
    if (seqOv > (Number(shared.ov) || 0)) shared.ov = seqOv;
    if (seqPv > (Number(shared.pv) || 0)) shared.pv = seqPv;
  }
  const rebuilt = reconstructStateFromRows({
    store_settings: stRows,
    orders: orderRows,
    order_items: orderItemRows,
    promo_codes: promoRows,
    promo_redemptions: redemptionRows
  });
  shared.orders = rebuilt.shared.orders;
  shared.promos = rebuilt.shared.promos;
}

// Promos, customers, blacklist, favourites, messages, direct chats, feedback, reports, and sales ledger
// writers are modularized in ./repo/ordersAndCustomersRepo.ts and ./repo/engagementRepo.ts.


export async function restoreBackupPeopleToSupabase(added: {
  customers: any[];
  orders: any[];
  salesLedger: any[];
  feedback: any[];
  blacklistedPhones: any[];
  blacklistedEmails: any[];
  promos: any[];
  shared: any;
}): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const nowIso = new Date().toISOString();
  const runBounded = async <T>(items: T[], fn: (item: T) => Promise<void>, concurrency = 10) => {
    for (let i = 0; i < items.length; i += concurrency) {
      await Promise.all(items.slice(i, i + concurrency).map(fn));
    }
  };
  await runBounded(added.customers, (c) => upsertCustomerInSupabase(c));
  await runBounded(added.promos, (p) => upsertPromoInSupabase(p));
  await runBounded(added.feedback, (f) => upsertFeedbackInSupabase(f));
  if (added.salesLedger.length) {
    await upsertBatches('sales_ledger', added.salesLedger.map((l: any) => ({
      id: String(l.id),
      amount: cleanInt(l.amount, 0),
      at: toIso(l.at, nowIso),
      items: Array.isArray(l.items) ? l.items : []
    })), 'id');
  }
  if (added.orders.length) {
    const orderRows: any[] = [];
    const itemRows: any[] = [];
    for (const o of added.orders) {
      if (!o?.id) continue;
      const oid = String(o.id);
      orderRows.push({
        id: oid,
        order_number: Math.max(1, cleanInt(o.orderNumber, 1)),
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
        status: String(o.status || 'pending'),
        order_token: o.orderToken ? String(o.orderToken) : null,
        assigned_rider: o.assignedRider ? String(o.assignedRider) : null,
        assigned_driver_id: o.assignedDriverId || o.driverId ? String(o.assignedDriverId || o.driverId) : null,
        packing_at: o.packingAt ? toIso(o.packingAt) : null,
        accepted_at: o.acceptedAt ? toIso(o.acceptedAt) : null,
        dispatched_at: o.dispatchedAt ? toIso(o.dispatchedAt) : null,
        delivered_at: o.deliveredAt ? toIso(o.deliveredAt) : null,
        completed_at: o.completedAt ? toIso(o.completedAt) : null,
        cancelled_at: o.cancelledAt ? toIso(o.cancelledAt) : null,
        rejected_at: o.rejectedAt ? toIso(o.rejectedAt) : null,
        reject_reason: o.rejectReason ? String(o.rejectReason) : null,
        stock_hold: o.stockHold || null,
        returned_at: o.returnedAt ? toIso(o.returnedAt) : null,
        service_notes: Array.isArray(o.serviceNotes) ? o.serviceNotes.map(String) : [],
        payment: o.payment || null,
        tracking: o.tracking || (o.driverId ? { driverId: o.driverId } : null),
        created_at: toIso(o.createdAt, nowIso),
        updated_at: toIso(o.updatedAt || o.createdAt, nowIso)
      });
      (Array.isArray(o.items) ? o.items : []).forEach((it: any, idx: number) => {
        itemRows.push({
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
    }
    await upsertBatches('orders', orderRows, 'id');
    const orderIds = orderRows.map((r) => String(r.id)).filter(Boolean);
    if (orderIds.length) {
      const sb = requireSupabaseAdmin();
      await sb.from('order_items').delete().in('order_id', orderIds);
    }
    await upsertBatches('order_items', itemRows, 'id');
  }
  if (added.blacklistedPhones.length || added.blacklistedEmails.length) {
    await saveBlacklistStateInSupabase(added.shared);
  }
  await saveSettingsAndVersionsToSupabase(added.shared);
}

export async function replaceOrderItemsInSupabase(orders: any[]): Promise<void> {
  if (!isSupabaseConfigured() || !Array.isArray(orders) || !orders.length) return;
  const sb = requireSupabaseAdmin();
  const orderIds: string[] = [];
  const itemRows: any[] = [];
  for (const o of orders) {
    if (!o?.id) continue;
    const oid = String(o.id);
    orderIds.push(oid);
    (Array.isArray(o.items) ? o.items : []).forEach((it: any, idx: number) => {
      itemRows.push({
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
  }
  if (orderIds.length) {
    const { error } = await sb.from('order_items').delete().in('order_id', orderIds);
    if (error) throw new Error(`order_items delete failed: ${sanitizeErr(error)}`);
  }
  if (itemRows.length) {
    await upsertBatches('order_items', itemRows, 'id');
  }
}

export async function resetSalesInSupabase(shared: any, groupsChanged = false): Promise<{ ok: boolean; skipped?: boolean }> {
  if (!isSupabaseConfigured()) return { ok: true, skipped: true };
  const sb = requireSupabaseAdmin();
  const ledgerRows = await fetchAllRows('sales_ledger', 'id');
  const ids = ledgerRows.map((r: any) => String(r.id)).filter(Boolean);
  if (ids.length) {
    await deleteByIds('sales_ledger', 'id', ids);
  }
  const { error: oosErr } = await sb.from('products').update({ oos_count: 0, updated_at: new Date().toISOString() }).gt('oos_count', 0);
  if (oosErr) throw new Error(`products oos_count reset failed: ${sanitizeErr(oosErr)}`);
  if (groupsChanged && Array.isArray(shared.groups)) {
    primeCatalogSyncFingerprints(shared.groups);
  }
  await saveSettingsAndVersionsToSupabase(shared);
  return { ok: true };
}

// Sessions, security state, devices, drivers, tokens, audit, trash, push, email, chat cache,
// ops telemetry, and paginated queries are re-exported from ./repo/opsAndSecurityRepo.ts.

