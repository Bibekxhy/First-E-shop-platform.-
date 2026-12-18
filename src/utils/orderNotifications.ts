/**
 * Order Notification Workflow Utility.
 *
 * Requirements:
 *  1. Asks users for site notification permission.
 *  2. Sends exactly 2 notifications per order:
 *     - 1 when order is dispatched (received / out for delivery)
 *     - 1 when order is completed (delivered)
 *  3. Batches multiple orders (e.g. 2 or 3 orders placed together or accepted together)
 *     into a SINGLE combined notification when accepted or delivered at once.
 *  4. Provides both Web Notifications API and an interactive in-app toast banner fallback.
 *  5. Web Audio API gentle notification chime.
 */

import { CustomerOrder } from '../types/store';
import { createWarmChain, getSharedAudioContext, scheduleSoftSineNote } from './orderSound';

const STORAGE_KEY = 'np_order_notifications_v1';

interface NotifiedRecord {
  dispatched?: boolean;
  completed?: boolean;
  dispatchedAt?: string;
  completedAt?: string;
}

type NotifiedMap = Record<string, NotifiedRecord>;

const MAX_RECORD_AGE_MS = 30 * 24 * 60 * 60 * 1000;

// Retrieve persisted notification history to ensure 1 notification per event per order
export const getNotifiedMap = (): NotifiedMap => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

export const saveNotifiedMap = (map: NotifiedMap) => {
  try {
    const cutoff = Date.now() - MAX_RECORD_AGE_MS;
    const pruned: NotifiedMap = {};
    for (const [id, rec] of Object.entries(map || {})) {
      if (!rec) continue;
      const ts = Math.max(
        rec.completedAt ? Date.parse(rec.completedAt) || 0 : 0,
        rec.dispatchedAt ? Date.parse(rec.dispatchedAt) || 0 : 0
      );
      if (!ts || ts >= cutoff) pruned[id] = rec;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pruned));
  } catch {}
};

/** Mark order IDs as already announced (e.g. when InboxToaster shows a missed notification) so the live banner does not repeat it. */
export const markOrdersNotified = (orderIds: string[] | undefined, kind: 'accepted' | 'delivered') => {
  if (!Array.isArray(orderIds) || orderIds.length === 0) return;
  const history = getNotifiedMap();
  const nowIso = new Date().toISOString();
  let dirty = false;
  for (const rawId of orderIds) {
    const id = String(rawId || '').trim();
    if (!id) continue;
    if (!history[id]) history[id] = {};
    if (kind === 'accepted' && !history[id].dispatched) {
      history[id].dispatched = true;
      history[id].dispatchedAt = nowIso;
      dirty = true;
    } else if (kind === 'delivered' && !history[id].completed) {
      history[id].completed = true;
      history[id].completedAt = nowIso;
      dirty = true;
    }
  }
  if (dirty) saveNotifiedMap(history);
};

// Shop name used in the "Customer Care" wording (kept up to date by the store context)
let brandName = 'our shop';
export const setNotificationBrand = (name?: string) => { if (name && name.trim()) brandName = name.trim(); };
const whatWasOrdered = (list: CustomerOrder[]): string => {
  const names = Array.from(new Set(list.flatMap((o) => (o.items || []).map((it) => String(it.name || '').trim())).filter(Boolean)));
  return names.length ? names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2} more` : '') : brandName;
};

export const isNotificationSupported = (): boolean => {
  return typeof window !== 'undefined' && 'Notification' in window;
};

export const getNotificationPermission = (): NotificationPermission | 'unsupported' => {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
};

// The service worker lets Android phones show the notification (they refuse `new Notification()`)
let swReg: ServiceWorkerRegistration | null = null;
let swRegPromise: Promise<ServiceWorkerRegistration | null> | null = null;
export const registerNotificationWorker = async (): Promise<ServiceWorkerRegistration | null> => {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
    if (swReg) return swReg;
    if (!swRegPromise) {
      swRegPromise = navigator.serviceWorker
        .register('/sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          swReg = reg;
          return reg;
        })
        .catch(() => {
          swRegPromise = null;
          return null;
        });
    }
    return await swRegPromise;
  } catch {
    return null;
  }
};

// Shows a notification: through the service worker when there is one, else the plain browser one
const showNative = async (title: string, body: string, tag: string) => {
  const opts: NotificationOptions & { renotify?: boolean } = { body, icon: '/assets/brand-icon-192.png', badge: '/assets/notification-badge.png?v=4', tag, renotify: false };
  try {
    const reg = swReg || (typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? await Promise.race([navigator.serviceWorker.ready, new Promise<undefined>((r) => setTimeout(r, 1500))])
      : undefined);
    if (reg && 'showNotification' in reg) { await (reg as ServiceWorkerRegistration).showNotification(title, opts); return; }
  } catch { /* fall back below */ }
  try {
    const n = new Notification(title, opts);
    n.onclick = () => { window.focus(); n.close(); };
  } catch (err) {
    console.warn('Native notification failed', err);
  }
};

/** True when the page sits inside another page (e.g. the AI Studio preview): browsers refuse the permission question there. */
export const isInsideFrame = (): boolean => {
  try { return window.self !== window.top; } catch { return true; }
};

export const requestNotificationPermission = async (): Promise<NotificationPermission | 'unsupported'> => {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    // old Safari only knows the callback form
    const res: NotificationPermission = await new Promise((resolve) => {
      const r: Promise<NotificationPermission> | undefined = Notification.requestPermission((v) => resolve(v));
      if (r && typeof r.then === 'function') r.then(resolve, () => resolve(Notification.permission));
    });
    if (res === 'granted') {
      // proof for the customer that it works
      void showNative('Notifications are ON ✅', `You will get a message from ${brandName} when your order is accepted and when it is completed.`, 'notif-on');
    }
    return res;
  } catch {
    return Notification.permission;
  }
};

// Soft, ear-friendly notification chime (warm A4 + D4 -> D5 gentle bell-drop)
export const playNotificationChime = () => {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;

    const trigger = () => {
      const now = ctx.currentTime;
      const chain = createWarmChain(ctx, 0.75, 2000);

      // Soft opening note (A4 = 440 Hz + warm D4 = 293.66 Hz undertone)
      scheduleSoftSineNote(ctx, chain, 440.0, now, 0.13, 0.024, 0.38);
      scheduleSoftSineNote(ctx, chain, 293.66, now, 0.055, 0.026, 0.34);

      // Calm resolving note (D5 = 587.33 Hz)
      scheduleSoftSineNote(ctx, chain, 587.33, now + 0.14, 0.15, 0.028, 0.6);
    };

    if (ctx.state === 'suspended') {
      void ctx.resume().then(trigger).catch(() => {});
    } else {
      trigger();
    }
  } catch {
    // Ignore audio errors on restricted or unsupported environments
  }
};

export interface InAppNotification {
  id: string;
  type: 'dispatch' | 'completed';
  title: string;
  body: string;
  orderNumbers: number[];
  timestamp: number;
}

// Global batching accumulator
interface BatchItem {
  order: CustomerOrder;
  type: 'dispatch' | 'completed';
}

let batchQueue: BatchItem[] = [];
let batchTimer: ReturnType<typeof setTimeout> | null = null;
let inAppListeners: ((notif: InAppNotification) => void)[] = [];
const emittedBatchKeys = new Set<string>();

export const subscribeInAppNotification = (fn: (notif: InAppNotification) => void) => {
  inAppListeners.push(fn);
  return () => {
    inAppListeners = inAppListeners.filter((l) => l !== fn);
  };
};

const notifySubscribers = (notif: InAppNotification) => {
  inAppListeners.forEach((fn) => {
    try {
      fn(notif);
    } catch (e) {
      console.warn('Notification listener error', e);
    }
  });
};

// Send browser native notification
const emitBrowserNotification = (title: string, body: string, tag: string) => {
  if (isNotificationSupported() && Notification.permission === 'granted') void showNative(title, body, tag);
};

// Flush the batched queue and emit combined notifications
const flushBatch = () => {
  if (batchQueue.length === 0) return;

  const currentItems = [...batchQueue];
  batchQueue = [];
  batchTimer = null;

  // Group by type (dispatch vs completed)
  const dispatchItems = currentItems.filter((it) => it.type === 'dispatch');
  const completedItems = currentItems.filter((it) => it.type === 'completed');

  const history = getNotifiedMap();
  let historyDirty = false;

  // 1. Process Dispatch batch
  if (dispatchItems.length > 0) {
    const orders = dispatchItems.map((it) => it.order);
    const orderNums = orders.map((o) => o.orderNumber).sort((a, b) => a - b);
    const rider = orders.find((o) => o.assignedRider)?.assignedRider;

    const alreadyAccepted = orders.some((o) => Boolean(o.acceptedAt || o.packingAt));
    // short: the title says what happened, the body names what was ordered
    const title = alreadyAccepted
      ? (orders.length === 1 ? `Your order #${orders[0].orderNumber} is on the way 🚚` : `Your ${orders.length} orders are on the way 🚚`)
      : (orders.length === 1 ? `Your order #${orders[0].orderNumber} accepted ✅` : `Your ${orders.length} orders accepted ✅`);
    const body = (orders.length === 1 ? whatWasOrdered(orders) : `#${orderNums.join(', #')}`) + (rider ? ` · Delivery: ${rider}` : '');

    // Ensure persisted history has dispatched marked
    const nowIso = new Date().toISOString();
    orders.forEach((o) => {
      if (!history[o.id]) history[o.id] = {};
      if (!history[o.id].dispatched) {
        history[o.id].dispatched = true;
        history[o.id].dispatchedAt = nowIso;
        historyDirty = true;
      }
    });

    const batchKey = `dispatch:${orders.map((o) => o.id).sort().join(',')}`;
    if (!emittedBatchKeys.has(batchKey)) {
      emittedBatchKeys.add(batchKey);
      playNotificationChime();
      emitBrowserNotification(title, body, `dispatch-${orderNums.join('-')}`);
      notifySubscribers({
        id: `dispatch-${Date.now()}`,
        type: 'dispatch',
        title,
        body,
        orderNumbers: orderNums,
        timestamp: Date.now()
      });
    }
  }

  // 2. Process Completed batch
  if (completedItems.length > 0) {
    const orders = completedItems.map((it) => it.order);
    const orderNums = orders.map((o) => o.orderNumber).sort((a, b) => a - b);

    const title = orders.length === 1 ? `Your order #${orders[0].orderNumber} completed ✅` : `Your ${orders.length} orders completed ✅`;
    const body = orders.length === 1 ? whatWasOrdered(orders) : `#${orderNums.join(', #')}`;

    const nowIso = new Date().toISOString();
    orders.forEach((o) => {
      if (!history[o.id]) history[o.id] = {};
      if (!history[o.id].completed) {
        history[o.id].completed = true;
        history[o.id].completedAt = nowIso;
        historyDirty = true;
      }
    });

    const batchKey = `completed:${orders.map((o) => o.id).sort().join(',')}`;
    if (!emittedBatchKeys.has(batchKey)) {
      emittedBatchKeys.add(batchKey);
      playNotificationChime();
      emitBrowserNotification(title, body, `completed-${orderNums.join('-')}`);
      notifySubscribers({
        id: `completed-${Date.now()}`,
        type: 'completed',
        title,
        body,
        orderNumbers: orderNums,
        timestamp: Date.now()
      });
    }
  }

  if (historyDirty) saveNotifiedMap(history);
};

/**
 * Enqueue order for notification.
 * Marks persisted history immediately (preventing duplicate InboxToaster popups or multi-tab chimes)
 * and uses a 1000ms debounce window so multiple orders updated together merge into ONE notification.
 */
export const queueOrderNotification = (order: CustomerOrder, type: 'dispatch' | 'completed') => {
  const history = getNotifiedMap();
  const existing = history[order.id];

  // Already notified for this milestone? Do not send duplicate
  if (type === 'dispatch' && existing?.dispatched) return;
  if (type === 'completed' && existing?.completed) return;

  // Persist immediately before the 1000ms debounce so InboxToaster and sibling tabs never double-fire
  const nowIso = new Date().toISOString();
  if (!history[order.id]) history[order.id] = {};
  if (type === 'dispatch') {
    history[order.id].dispatched = true;
    history[order.id].dispatchedAt = nowIso;
  } else {
    history[order.id].completed = true;
    history[order.id].completedAt = nowIso;
  }
  saveNotifiedMap(history);

  // Check if already in queue
  const alreadyInQueue = batchQueue.some((b) => b.order.id === order.id && b.type === type);
  if (!alreadyInQueue) {
    batchQueue.push({ order, type });
  }

  if (batchTimer) {
    clearTimeout(batchTimer);
  }
  // Wait 1000ms to collect any other orders accepted or updated at once
  batchTimer = setTimeout(flushBatch, 1000);
};

/**
 * Convert URL-safe base64 VAPID public key to Uint8Array for pushManager.subscribe
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/** true when a browser push subscription was made with exactly this server key */
export function sameApplicationServerKey(have: ArrayBuffer | Uint8Array, want: Uint8Array): boolean {
  const a = have instanceof Uint8Array ? have : new Uint8Array(have);
  return a.length === want.length && a.every((v, i) => v === want[i]);
}

/**
 * Register service worker and subscribe customer device to real Web Push.
 * Sends subscription to POST /api/push/subscribe.
 * Wrapped completely in try/catch to never crash if push or service worker is unavailable.
 */
export async function syncPushSubscription(): Promise<boolean> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return false;
  }
  try {
    const keyRes = await fetch('/api/push/key');
    if (!keyRes.ok) return false;
    const keyData = await keyRes.json();
    const publicKey = keyData?.publicKey;
    if (!publicKey) return false;

    // Register service worker
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;

    // Check existing subscription or subscribe
    let subscription = await reg.pushManager.getSubscription();
    // The shop's push key changes when the server's data folder is wiped (a redeploy). A subscription made with the OLD key is
    // refused by the push service for ever, silently. So a subscription whose key differs from the shop's current one is replaced.
    if (subscription) {
      try {
        const have = subscription.options?.applicationServerKey;
        if (have && !sameApplicationServerKey(have as ArrayBuffer, urlBase64ToUint8Array(publicKey))) { await subscription.unsubscribe(); subscription = null; }
      } catch { /* if the key cannot be read, the existing subscription is kept */ }
    }
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource
      });
    }

    if (!subscription) return false;

    // Send subscription to server
    const subRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription })
    });
    return subRes.ok;
  } catch (err) {
    // In iframe or unsupported sandbox environment, fail gracefully
    console.warn('[push] subscription sync not available in this environment:', err);
    return false;
  }
}

