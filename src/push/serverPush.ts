import path from 'path';
import net from 'node:net';
import dns from 'node:dns';
import * as wp from 'web-push';
import { readJsonDurable, writeJsonDurable } from '../storage/durableStore.ts';
import {
  saveVapidKeysInSupabase,
  syncPushStoreInSupabase,
  upsertPushSubscriptionInSupabase,
  deletePushSubscriptionInSupabase,
  upsertPushMilestonesBatchInSupabase
} from '../db/supabaseRepo.ts';

const webpush = (wp as any).default || wp;

export interface PushSubscriptionData {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  addedAt?: string;
  userAgent?: string;
}

export interface PushStoreData {
  subscriptions: Record<string, PushSubscriptionData[]>; // customerNumber -> list of devices
  pushedMilestones: Record<string, { dispatched?: boolean; completed?: boolean; dispatchedAt?: string; completedAt?: string }>;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export interface PushMessagePayload {
  title: string;
  body: string;
  tag: string;
  icon?: string;
  badge?: string;
  url?: string;
}

let activeVapidKeys: VapidKeys | null = null;
let pushDataFile = '';
let vapidDataFile = '';
let activeShopEmail = '';
let pushSender: any = webpush;
let memPushStore: PushStoreData | null = null;

const MAX_DEVICES_PER_CUSTOMER = 5;

function applyVapidToSender(keys: VapidKeys, shopEmail?: string) {
  const rawEmail = (shopEmail || activeShopEmail || '').trim() || 'shop@example.com';
  const mailSubject = (process.env.VAPID_SUBJECT || '').trim() || (rawEmail.startsWith('mailto:') ? rawEmail : `mailto:${rawEmail}`);
  try {
    if (pushSender.setVapidDetails) {
      pushSender.setVapidDetails(mailSubject, keys.publicKey, keys.privateKey);
    }
  } catch (err) {
    console.warn('[push] setVapidDetails warning:', err);
  }
}

/** Initializes VAPID keys, subject, and storage paths. Safe to call multiple times. */
export function initPushService(options: {
  dataDir: string;
  shopEmail?: string;
  senderOverride?: any;
}): { publicKey: string } {
  const { dataDir, shopEmail, senderOverride } = options;
  if (senderOverride) {
    pushSender = senderOverride;
  } else {
    pushSender = webpush;
  }
  activeShopEmail = shopEmail || activeShopEmail;
  memPushStore = null;

  pushDataFile = path.join(dataDir, 'push.json');
  vapidDataFile = path.join(dataDir, 'vapid.json');

  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();

  let keys: VapidKeys | null = null;

  if (envPublic && envPrivate) {
    keys = { publicKey: envPublic, privateKey: envPrivate };
  } else {
    // Check durable storage
    const stored = readJsonDurable<VapidKeys>(vapidDataFile);
    if (stored.data && stored.data.publicKey && stored.data.privateKey) {
      keys = stored.data;
    } else {
      // Generate once and write to durable storage
      const generated = pushSender.generateVAPIDKeys ? pushSender.generateVAPIDKeys() : webpush.generateVAPIDKeys();
      keys = { publicKey: generated.publicKey, privateKey: generated.privateKey };
      writeJsonDurable(vapidDataFile, keys);
    }
  }

  activeVapidKeys = keys;
  applyVapidToSender(keys, shopEmail);

  return { publicKey: keys.publicKey };
}

/** Adopts hydrated Supabase push subscriptions, milestones, and persisted VAPID keys. */
export function hydratePushFromSupabase(data: PushStoreData, vapid?: VapidKeys | null, shopEmail?: string): void {
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (!envPublic || !envPrivate) {
    if (vapid?.publicKey && vapid?.privateKey) {
      activeVapidKeys = { publicKey: vapid.publicKey, privateKey: vapid.privateKey };
      if (vapidDataFile) {
        try { writeJsonDurable(vapidDataFile, activeVapidKeys); } catch { /* best effort */ }
      }
      applyVapidToSender(activeVapidKeys, shopEmail);
    } else if (activeVapidKeys) {
      void saveVapidKeysInSupabase(activeVapidKeys).catch(() => { /* best effort */ });
    }
  }
  const normalized: PushStoreData = {
    subscriptions: data?.subscriptions || {},
    pushedMilestones: data?.pushedMilestones || {}
  };
  memPushStore = normalized;
  if (pushDataFile) {
    try { writeJsonDurable(pushDataFile, normalized); } catch { /* best effort */ }
  }
}

/** For the owner's "show my push keys" screen only: the keys in use and whether they already come from the Secrets. */
export function getVapidKeysForOwner(): { publicKey: string; privateKey: string; fromSecrets: boolean } | null {
  if (!activeVapidKeys) return null;
  const fromSecrets = Boolean((process.env.VAPID_PUBLIC_KEY || '').trim() && (process.env.VAPID_PRIVATE_KEY || '').trim());
  return { publicKey: activeVapidKeys.publicKey, privateKey: fromSecrets ? '' : activeVapidKeys.privateKey, fromSecrets };
}

/** Get public VAPID key (never reveals private key). */
export function getVapidPublicKey(): string {
  if (activeVapidKeys?.publicKey) return activeVapidKeys.publicKey;
  const envKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  if (envKey) return envKey;
  return '';
}

/** Read push store from memory/disk. */
export function getPushStore(): PushStoreData {
  if (memPushStore) return memPushStore;
  if (!pushDataFile) return { subscriptions: {}, pushedMilestones: {} };
  const res = readJsonDurable<PushStoreData>(pushDataFile);
  const data = res.data || { subscriptions: {}, pushedMilestones: {} };
  if (!data.subscriptions) data.subscriptions = {};
  if (!data.pushedMilestones) data.pushedMilestones = {};
  memPushStore = data;
  return data;
}

/** Save push store to Supabase and disk. */
export function savePushStore(data: PushStoreData, skipRemoteSync = false): boolean {
  memPushStore = data;
  if (!skipRemoteSync) {
    void syncPushStoreInSupabase(data).catch(() => { /* best effort */ });
  }
  if (!pushDataFile) return true;
  try {
    writeJsonDurable(pushDataFile, data);
    return true;
  } catch {
    return false;
  }
}

const PUSH_KEY_RE = /^[A-Za-z0-9\-_=]{6,256}$/;

/** Returns true if an IPv4 or IPv6 address is loopback, private, link-local, CGNAT, ULA, or otherwise non-public. */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;
  if (ip.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(ip.slice(7));
  }
  const v = net.isIP(ip);
  if (v === 4) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark 198.18.0.0/15
    if (a >= 224) return true; // multicast & reserved
    return false;
  }
  if (v === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab]/.test(ip)) return true; // link-local fe80::/10
    if (ip.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

/** Synchronous SSRF guard: Web Push endpoints must be public HTTPS URLs on port 443 without credentials or IP literals. */
export function isSafePushEndpoint(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host || !host.includes('.') || /\s/.test(host)) return false;
  if (net.isIP(host) !== 0) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa') ||
    host === 'metadata.google.internal'
  ) {
    return false;
  }
  return true;
}

/** Validates Web Push subscription cryptographic keys (p256dh & auth). */
export function isValidPushKeys(keys: any): boolean {
  if (!keys || typeof keys !== 'object') return false;
  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : '';
  const auth = typeof keys.auth === 'string' ? keys.auth.trim() : '';
  return PUSH_KEY_RE.test(p256dh) && PUSH_KEY_RE.test(auth);
}

/** Async DNS check blocking DNS-rebinding or hostnames that resolve to private/loopback/metadata IP ranges. */
export async function verifyPushEndpointDns(rawUrl: unknown): Promise<boolean> {
  if (!isSafePushEndpoint(rawUrl)) return false;
  try {
    const parsed = new URL(String(rawUrl).trim());
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    const records = await dns.promises.lookup(host, { all: true });
    if (!Array.isArray(records) || records.length === 0) return false;
    return records.every((rec) => rec?.address && !isPrivateOrReservedIp(rec.address));
  } catch {
    return false;
  }
}

/** Register or update a device subscription for a customer. */
export function addSubscription(customerNumber: string, subscription: any, userAgent?: string): boolean {
  if (!customerNumber || !subscription || !isSafePushEndpoint(subscription.endpoint) || !isValidPushKeys(subscription.keys)) {
    return false;
  }
  const cNum = customerNumber.trim();
  const cleanEndpoint = String(subscription.endpoint).trim();
  const store = getPushStore();

  // Ensure a browser push endpoint belongs exclusively to the currently subscribing account
  // so switching accounts on a shared phone/browser cannot leak the previous customer's notifications.
  const detachedFromCustomers: string[] = [];
  for (const [otherNum, otherList] of Object.entries(store.subscriptions)) {
    if (otherNum === cNum || !Array.isArray(otherList)) continue;
    const remaining = otherList.filter((s) => s.endpoint !== cleanEndpoint);
    if (remaining.length !== otherList.length) {
      if (remaining.length > 0) store.subscriptions[otherNum] = remaining;
      else delete store.subscriptions[otherNum];
      detachedFromCustomers.push(otherNum);
    }
  }

  const currentList = store.subscriptions[cNum] || [];
  // Dedupe by endpoint
  const filtered = currentList.filter((s) => s.endpoint !== cleanEndpoint);

  const newSub: PushSubscriptionData = {
    endpoint: cleanEndpoint,
    expirationTime: subscription.expirationTime || null,
    keys: {
      p256dh: String(subscription.keys.p256dh || '').trim(),
      auth: String(subscription.keys.auth || '').trim()
    },
    addedAt: new Date().toISOString(),
    userAgent: userAgent ? String(userAgent).slice(0, 150) : undefined
  };

  // Add new subscription at the beginning and cap at MAX_DEVICES_PER_CUSTOMER
  filtered.unshift(newSub);
  const kept = filtered.slice(0, MAX_DEVICES_PER_CUSTOMER);
  const prunedEndpoints = filtered.slice(MAX_DEVICES_PER_CUSTOMER).map((s) => s.endpoint).filter(Boolean);
  store.subscriptions[cNum] = kept;

  const ok = savePushStore(store, true);
  if (ok) {
    for (const prevCust of detachedFromCustomers) {
      void deletePushSubscriptionInSupabase(prevCust, cleanEndpoint).catch(() => { /* best effort */ });
    }
    void upsertPushSubscriptionInSupabase(cNum, newSub, prunedEndpoints).catch(() => { /* best effort */ });
  }
  return ok;
}

/** Unsubscribe a customer device by endpoint. */
export function removeSubscription(customerNumber: string, endpoint: string): boolean {
  if (!customerNumber || !endpoint) return false;
  const cNum = customerNumber.trim();
  const store = getPushStore();
  const currentList = store.subscriptions[cNum];
  if (!currentList) return true;

  store.subscriptions[cNum] = currentList.filter((s) => s.endpoint !== endpoint);
  const ok = savePushStore(store, true);
  if (ok) {
    void deletePushSubscriptionInSupabase(endpoint, cNum).catch(() => { /* best effort */ });
  }
  return ok;
}

/** Remove an endpoint globally across all customer records (e.g. on 404 or 410 Unregistered). */
export function removeDeadEndpoint(endpoint: string): void {
  if (!endpoint) return;
  const store = getPushStore();
  let changed = false;
  for (const cNum of Object.keys(store.subscriptions)) {
    const list = store.subscriptions[cNum];
    const remaining = list.filter((s) => s.endpoint !== endpoint);
    if (remaining.length !== list.length) {
      store.subscriptions[cNum] = remaining;
      changed = true;
    }
  }
  if (changed) {
    savePushStore(store, true);
    void deletePushSubscriptionInSupabase(endpoint).catch(() => { /* best effort */ });
  }
}

/** Format milestone notification payload according to shop requirements. */
export function formatMilestoneMessage(params: {
  orders: any[];
  transition: 'out_for_delivery' | 'completed';
  customer?: any;
  shopName?: string;
}): PushMessagePayload {
  const { orders, transition, customer } = params;
  const shopName = (params.shopName || 'our shop').trim();
  const firstOrder = orders[0] || {};
  const cName = customer?.name || firstOrder.customerName || '';
  const firstName = String(cName).trim().split(/\s+/)[0] || 'there';

  const orderNums = orders
    .map((o) => Number(o.orderNumber) || 0)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);

  const rider = orders.find((o) => o.assignedRider && String(o.assignedRider).trim())?.assignedRider?.trim();

  // Short and clear: the title (shown bold by the phone) says what happened, the body names what was ordered.
  const what = (list: any[]) => {
    const names = list.flatMap((o) => (Array.isArray(o?.items) ? o.items : [])).map((it: any) => String(it?.name || '').trim()).filter(Boolean);
    const uniq = Array.from(new Set(names));
    if (!uniq.length) return shopName;
    return uniq.slice(0, 2).join(', ') + (uniq.length > 2 ? ` +${uniq.length - 2} more` : '');
  };
  const verb = transition === 'out_for_delivery' ? 'accepted' : 'completed';
  const tag = `${transition === 'out_for_delivery' ? 'dispatch' : 'completed'}-${orderNums.join('-')}`;
  const num = orderNums[0] || firstOrder.orderNumber || 1;
  const title = orders.length <= 1 ? `Your order #${num} ${verb} ✅` : `Your ${orders.length} orders ${verb} ✅`;
  const callRider = transition === 'out_for_delivery' && rider ? ` · Delivery: ${rider}` : '';
  const body = (orders.length <= 1 ? what(orders) : `#${orderNums.join(', #')}`) + callRider;

  return {
    title,
    body,
    tag,
    icon: '/assets/brand-icon-192.png',
    badge: '/assets/notification-badge.png?v=4',
    url: '/'
  };
}

/** Check if an order was already pushed for this milestone. */
export function isOrderAlreadyPushed(orderId: string, milestone: 'dispatched' | 'completed'): boolean {
  if (!orderId) return false;
  const store = getPushStore();
  const rec = store.pushedMilestones[orderId];
  if (!rec) return false;
  return milestone === 'dispatched' ? Boolean(rec.dispatched) : Boolean(rec.completed);
}

/**
 * Sends real Web Push notification for order status transitions.
 * - Groups orders by customer
 * - Filters out already-pushed orders for this milestone
 * - Formats 1 combined notification
 * - Prunes dead endpoints (404/410)
 * - Returns the number of successful pushes
 */
export async function sendOrderTransitionPush(params: {
  orders: any[];
  transition: 'out_for_delivery' | 'completed';
  customer?: any;
  shopName?: string;
  senderOverride?: any;
}): Promise<number> {
  const { orders, transition, customer, shopName, senderOverride } = params;
  if (!orders || orders.length === 0) return 0;

  const milestone = transition === 'out_for_delivery' ? 'dispatched' : 'completed';
  const store = getPushStore();

  // Filter out orders that have already been pushed for this milestone
  const pendingOrders = orders.filter((o) => {
    if (!o || !o.id) return false;
    const rec = store.pushedMilestones[o.id];
    if (!rec) return true;
    return milestone === 'dispatched' ? !rec.dispatched : !rec.completed;
  });

  if (pendingOrders.length === 0) {
    return 0; // Already pushed for all orders in this batch
  }

  const customerNumber = customer?.customerNumber || pendingOrders[0]?.customerNumber;
  if (!customerNumber) return 0;

  const subscriptions = store.subscriptions[customerNumber] || [];

  // Mark pending orders as pushed in milestones record immediately to prevent race conditions
  const nowIso = new Date().toISOString();
  const milestoneDelta: Record<string, any> = {};
  pendingOrders.forEach((o) => {
    if (!store.pushedMilestones[o.id]) store.pushedMilestones[o.id] = {};
    if (milestone === 'dispatched') {
      store.pushedMilestones[o.id].dispatched = true;
      store.pushedMilestones[o.id].dispatchedAt = nowIso;
    } else {
      store.pushedMilestones[o.id].completed = true;
      store.pushedMilestones[o.id].completedAt = nowIso;
    }
    milestoneDelta[o.id] = store.pushedMilestones[o.id];
  });
  savePushStore(store, true);
  void upsertPushMilestonesBatchInSupabase(milestoneDelta).catch(() => { /* best effort */ });

  if (subscriptions.length === 0) {
    return 0;
  }

  const payload = formatMilestoneMessage({
    orders: pendingOrders,
    transition,
    customer,
    shopName
  });

  const sender = senderOverride || pushSender || webpush;
  const payloadStr = JSON.stringify(payload);
  let successCount = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      if (!isSafePushEndpoint(sub?.endpoint)) {
        removeDeadEndpoint(sub?.endpoint);
        return;
      }
      try {
        await sender.sendNotification(sub, payloadStr);
        successCount++;
      } catch (err: any) {
        const statusCode = Number(err?.statusCode ?? err?.status) || 0;
        // On 404 or 410, device unsubscribed or subscription expired: remove it
        if (statusCode === 404 || statusCode === 410) {
          removeDeadEndpoint(sub.endpoint);
        } else {
          console.warn(`[push] error sending to ${sub.endpoint.slice(0, 40)}:`, err?.message || err);
        }
      }
    })
  );

  return successCount;
}

/** Sends a direct Web Push alert to all subscribed devices of a customer (e.g. out-of-stock or restock alerts). */
export async function sendCustomerDirectPush(params: {
  customerNumber: string;
  title: string;
  body: string;
  tag: string;
  url?: string;
  senderOverride?: any;
}): Promise<number> {
  const { customerNumber, title, body, tag, senderOverride } = params;
  if (!customerNumber) return 0;
  const store = getPushStore();
  const subscriptions = store.subscriptions[customerNumber] || [];
  if (subscriptions.length === 0) return 0;

  const payload: PushMessagePayload = {
    title,
    body,
    tag,
    icon: '/assets/brand-icon-192.png',
    badge: '/assets/notification-badge.png?v=4',
    url: params.url || '/'
  };
  const sender = senderOverride || pushSender || webpush;
  const payloadStr = JSON.stringify(payload);
  let successCount = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      if (!isSafePushEndpoint(sub?.endpoint)) {
        removeDeadEndpoint(sub?.endpoint);
        return;
      }
      try {
        await sender.sendNotification(sub, payloadStr);
        successCount++;
      } catch (err: any) {
        const statusCode = Number(err?.statusCode ?? err?.status) || 0;
        if (statusCode === 404 || statusCode === 410) {
          removeDeadEndpoint(sub.endpoint);
        } else {
          console.warn(`[push] direct push error for ${sub.endpoint.slice(0, 40)}:`, err?.message || err);
        }
      }
    })
  );

  return successCount;
}

/** Returns count of unique subscribed customers and total active push device endpoints. */
export function getPushSubscriberStats(): { customerCount: number; deviceCount: number } {
  const store = getPushStore();
  let customerCount = 0;
  const endpoints = new Set<string>();
  for (const [, list] of Object.entries(store.subscriptions || {})) {
    if (!Array.isArray(list) || list.length === 0) continue;
    let hasValid = false;
    for (const sub of list) {
      if (sub?.endpoint && sub?.keys?.p256dh && sub?.keys?.auth) {
        endpoints.add(sub.endpoint);
        hasValid = true;
      }
    }
    if (hasValid) customerCount += 1;
  }
  return { customerCount, deviceCount: endpoints.size };
}

/** Broadcasts a promotional / sale Web Push notification to all opted-in customer devices. */
export async function sendSaleBroadcastPush(params: {
  title: string;
  body: string;
  tag: string;
  url?: string;
  senderOverride?: any;
}): Promise<{ sent: number; failed: number; totalDevices: number; customerCount: number }> {
  const store = getPushStore();
  const uniqueSubs = new Map<string, PushSubscriptionData>();
  let customerCount = 0;
  for (const [, list] of Object.entries(store.subscriptions || {})) {
    if (!Array.isArray(list) || list.length === 0) continue;
    let hasValid = false;
    for (const sub of list) {
      if (sub?.endpoint && sub?.keys?.p256dh && sub?.keys?.auth) {
        uniqueSubs.set(sub.endpoint, sub);
        hasValid = true;
      }
    }
    if (hasValid) customerCount += 1;
  }

  const targets = Array.from(uniqueSubs.values());
  if (targets.length === 0) {
    return { sent: 0, failed: 0, totalDevices: 0, customerCount: 0 };
  }

  const payload: PushMessagePayload = {
    title: String(params.title || 'Category Sale Live').slice(0, 120),
    body: String(params.body || 'Check out the latest offers now.').slice(0, 240),
    tag: String(params.tag || `sale-${Date.now()}`).slice(0, 80),
    icon: '/assets/brand-icon-192.png',
    badge: '/assets/notification-badge.png?v=4',
    url: params.url || '/?sale=1'
  };
  const sender = params.senderOverride || pushSender || webpush;
  const payloadStr = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;

  // Send in small concurrent batches so large subscriber lists stay responsive
  const BATCH_SIZE = 20;
  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    const batch = targets.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (sub) => {
        if (!isSafePushEndpoint(sub?.endpoint)) {
          removeDeadEndpoint(sub?.endpoint);
          failed += 1;
          return;
        }
        try {
          await sender.sendNotification(sub, payloadStr);
          sent += 1;
        } catch (err: any) {
          failed += 1;
          const statusCode = Number(err?.statusCode ?? err?.status) || 0;
          if (statusCode === 404 || statusCode === 410) {
            removeDeadEndpoint(sub.endpoint);
          } else {
            console.warn(`[push] sale broadcast error for ${sub.endpoint.slice(0, 40)}:`, err?.message || err);
          }
        }
      })
    );
  }

  return { sent, failed, totalDevices: targets.length, customerCount };
}
