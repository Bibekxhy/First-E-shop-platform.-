import { useSyncExternalStore } from 'react';
import type { CustomerOrder } from '../types/store';
import type { AddToBagInput } from './shoppingBag';

export const PENDING_ORDER_OUTBOX_KEY = 'np_pending_order_outbox_v1';
export const MAX_OUTBOX_ENTRIES = 25;
const OUTBOX_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours

/** Low-priority regenerable cache keys safe to evict if localStorage quota is full */
const EVICTABLE_CACHE_KEYS = [
  'np_store_staged_groups_v1',
  'np_store_groups_v1',
  'np_store_gv_v1',
  'np_customers_list_v1'
] as const;

export type PendingOutboxKind = 'create' | 'update';

export interface PendingOrderOutboxEntry {
  orderId: string;
  customerNumber: string;
  kind: PendingOutboxKind;
  order: CustomerOrder;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  lastAttemptAt?: number;
  lastError?: string;
  /** Optional Shopping Bag snapshot so items can be restored if the server refuses a queued order after reload */
  bagRollbackEntries?: AddToBagInput[];
}

interface OutboxEnvelope {
  v: 1;
  updatedAt: number;
  entries: PendingOrderOutboxEntry[];
}

type Listener = () => void;

const EMPTY_OUTBOX: PendingOrderOutboxEntry[] = [];
const listeners = new Set<Listener>();
let activeScope: string | null = null;
let hydratedScope: string | null = null;
let cache: PendingOrderOutboxEntry[] = EMPTY_OUTBOX;

function primaryKey(scope: string): string {
  return `${PENDING_ORDER_OUTBOX_KEY}:${scope}`;
}

function backupKey(scope: string): string {
  return `${PENDING_ORDER_OUTBOX_KEY}:${scope}:bak`;
}

/**
 * Safe localStorage writer that frees regenerable catalog caches if QuotaExceededError occurs,
 * ensuring critical customer bag and pending order mutations are never silently lost.
 */
export function safeWriteLocalStorage(key: string, value: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    for (const cacheKey of EVICTABLE_CACHE_KEYS) {
      if (cacheKey === key) continue;
      try {
        window.localStorage.removeItem(cacheKey);
      } catch {
        /* ignore */
      }
      try {
        window.localStorage.setItem(key, value);
        return true;
      } catch {
        /* keep freeing cache keys */
      }
    }
    return false;
  }
}

function sanitizeRollbackEntries(raw: unknown): AddToBagInput[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: AddToBagInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const productId = String(r.productId || '').trim();
    if (!productId) continue;
    out.push({
      productId,
      name: String(r.name || 'Product').trim().slice(0, 140) || 'Product',
      imageUrl: String(r.imageUrl || '').trim(),
      unitPrice: Math.max(0, Math.round(Number(r.unitPrice) || 0)),
      quantity: Math.max(1, Math.min(20, Math.floor(Number(r.quantity) || 1))),
      ...(r.selectedSize ? { selectedSize: String(r.selectedSize).trim() } : {}),
      ...(r.category ? { category: String(r.category).trim() } : {}),
      ...(r.comboPartId ? { comboPartId: String(r.comboPartId).trim() } : {}),
      ...(r.comboPartName ? { comboPartName: String(r.comboPartName).trim() } : {})
    });
    if (out.length >= 30) break;
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeEntry(raw: unknown, expectedScope: string, now: number): PendingOrderOutboxEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const order = r.order as CustomerOrder | undefined;
  if (!order || typeof order !== 'object' || typeof order.id !== 'string' || !order.id.trim()) {
    return null;
  }
  const orderId = String(r.orderId || order.id).trim();
  const customerNumber = String(r.customerNumber || order.customerNumber || expectedScope).trim();
  if (!orderId || customerNumber !== expectedScope) return null;
  const createdAt = Number.isFinite(Number(r.createdAt)) ? Number(r.createdAt) : now;
  const updatedAt = Number.isFinite(Number(r.updatedAt)) ? Number(r.updatedAt) : createdAt;
  if (now - updatedAt > OUTBOX_TTL_MS) return null;

  const kind: PendingOutboxKind = r.kind === 'update' ? 'update' : 'create';
  const attempts = Math.max(0, Math.floor(Number(r.attempts) || 0));
  const lastAttemptAt = Number.isFinite(Number(r.lastAttemptAt)) ? Number(r.lastAttemptAt) : undefined;
  const lastError = typeof r.lastError === 'string' && r.lastError.trim() ? r.lastError.trim().slice(0, 220) : undefined;
  const bagRollbackEntries = sanitizeRollbackEntries(r.bagRollbackEntries);

  return {
    orderId,
    customerNumber,
    kind,
    order,
    createdAt,
    updatedAt,
    attempts,
    ...(lastAttemptAt !== undefined ? { lastAttemptAt } : {}),
    ...(lastError ? { lastError } : {}),
    ...(bagRollbackEntries ? { bagRollbackEntries } : {})
  };
}

function parseEnvelope(raw: string | null, scope: string): PendingOrderOutboxEntry[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as OutboxEnvelope).entries)
      ? (parsed as OutboxEnvelope).entries
      : null;
    if (!list) return null;
    const now = Date.now();
    const out: PendingOrderOutboxEntry[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      const clean = sanitizeEntry(item, scope, now);
      if (!clean || seen.has(clean.orderId)) continue;
      seen.add(clean.orderId);
      out.push(clean);
      if (out.length >= MAX_OUTBOX_ENTRIES) break;
    }
    return out;
  } catch {
    return null;
  }
}

export function readPendingOrderOutboxForScope(scope: string | null): PendingOrderOutboxEntry[] {
  if (typeof window === 'undefined' || !scope) return EMPTY_OUTBOX;
  const cleanScope = String(scope).trim();
  if (!cleanScope) return EMPTY_OUTBOX;
  try {
    const primary = parseEnvelope(window.localStorage.getItem(primaryKey(cleanScope)), cleanScope);
    if (primary !== null) {
      return primary.length > 0 ? primary : EMPTY_OUTBOX;
    }
    const backup = parseEnvelope(window.localStorage.getItem(backupKey(cleanScope)), cleanScope);
    if (backup !== null) {
      // Repair corrupted primary key from shadow backup
      const payload = JSON.stringify({ v: 1, updatedAt: Date.now(), entries: backup } satisfies OutboxEnvelope);
      safeWriteLocalStorage(primaryKey(cleanScope), payload);
      return backup.length > 0 ? backup : EMPTY_OUTBOX;
    }
  } catch {
    /* ignore storage errors */
  }
  return EMPTY_OUTBOX;
}

function writeOutboxToStorage(scope: string, next: PendingOrderOutboxEntry[]): void {
  if (typeof window === 'undefined') return;
  const pKey = primaryKey(scope);
  const bKey = backupKey(scope);
  if (next.length === 0) {
    try {
      window.localStorage.removeItem(pKey);
      window.localStorage.removeItem(bKey);
    } catch {
      /* ignore */
    }
    return;
  }
  const serialized = JSON.stringify({
    v: 1,
    updatedAt: Date.now(),
    entries: next
  } satisfies OutboxEnvelope);
  safeWriteLocalStorage(pKey, serialized);
  try {
    window.localStorage.setItem(bKey, serialized);
  } catch {
    /* shadow backup is best-effort */
  }
}

function ensureHydrated(): void {
  if (!activeScope) {
    cache = EMPTY_OUTBOX;
    hydratedScope = null;
    return;
  }
  if (hydratedScope === activeScope) return;
  hydratedScope = activeScope;
  cache = readPendingOrderOutboxForScope(activeScope);
}

function emit(): void {
  listeners.forEach((fn) => fn());
}

function commit(next: PendingOrderOutboxEntry[]): void {
  if (!activeScope) {
    cache = EMPTY_OUTBOX;
    hydratedScope = null;
    return;
  }
  cache = next.length > 0 ? next : EMPTY_OUTBOX;
  hydratedScope = activeScope;
  writeOutboxToStorage(activeScope, cache);
  emit();
}

export function setPendingOrderOutboxScope(customerNumber: string | null | undefined): void {
  const nextScope = customerNumber ? String(customerNumber).trim() || null : null;
  if (nextScope === activeScope) {
    if (!nextScope && cache !== EMPTY_OUTBOX) {
      cache = EMPTY_OUTBOX;
      hydratedScope = null;
      emit();
    }
    return;
  }
  activeScope = nextScope;
  hydratedScope = nextScope;
  cache = nextScope ? readPendingOrderOutboxForScope(nextScope) : EMPTY_OUTBOX;
  emit();
}

export function getPendingOrderOutboxScope(): string | null {
  return activeScope;
}

export function getPendingOrderOutboxSnapshot(): PendingOrderOutboxEntry[] {
  ensureHydrated();
  return cache;
}

export function getPendingOrderOutboxServerSnapshot(): PendingOrderOutboxEntry[] {
  return EMPTY_OUTBOX;
}

export function subscribePendingOrderOutbox(listener: Listener): () => void {
  ensureHydrated();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePendingOrderOutbox(): PendingOrderOutboxEntry[] {
  return useSyncExternalStore(
    subscribePendingOrderOutbox,
    getPendingOrderOutboxSnapshot,
    getPendingOrderOutboxServerSnapshot
  );
}

/**
 * Enqueue a newly placed pending order or local pending-order mutation immediately to localStorage.
 * If an entry for `order.id` already exists (e.g. customer placed offline then cancelled offline),
 * preserves `kind: 'create'` and any `bagRollbackEntries`.
 */
export function enqueuePendingOrder(
  order: CustomerOrder,
  kind: PendingOutboxKind,
  opts?: { bagRollbackEntries?: AddToBagInput[] }
): void {
  const scope = String(order.customerNumber || activeScope || '').trim();
  if (!scope || !order?.id) return;
  if (activeScope !== scope) {
    activeScope = scope;
    hydratedScope = scope;
    cache = readPendingOrderOutboxForScope(scope);
  } else {
    ensureHydrated();
  }
  const now = Date.now();
  const idx = cache.findIndex((e) => e.orderId === order.id);
  const existing = idx >= 0 ? cache[idx] : null;
  const mergedEntry: PendingOrderOutboxEntry = {
    orderId: order.id,
    customerNumber: scope,
    kind: existing?.kind === 'create' ? 'create' : kind,
    order,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    attempts: existing?.attempts ?? 0,
    ...(existing?.lastAttemptAt !== undefined ? { lastAttemptAt: existing.lastAttemptAt } : {}),
    ...(existing?.lastError ? { lastError: existing.lastError } : {}),
    ...(opts?.bagRollbackEntries?.length
      ? { bagRollbackEntries: sanitizeRollbackEntries(opts.bagRollbackEntries) }
      : existing?.bagRollbackEntries?.length
      ? { bagRollbackEntries: existing.bagRollbackEntries }
      : {})
  };

  const next =
    idx >= 0
      ? cache.map((e, i) => (i === idx ? mergedEntry : e))
      : [mergedEntry, ...cache].slice(0, MAX_OUTBOX_ENTRIES);
  commit(next);
}

/** Attach Shopping Bag rollback items to an already-enqueued pending order (survives page reload). */
export function attachOutboxBagRollback(orderId: string, entries: AddToBagInput[]): void {
  if (!orderId || !entries.length || !activeScope) return;
  ensureHydrated();
  const idx = cache.findIndex((e) => e.orderId === orderId);
  if (idx < 0) return;
  const clean = sanitizeRollbackEntries(entries);
  if (!clean) return;
  const next = cache.map((e, i) =>
    i === idx ? { ...e, bagRollbackEntries: clean, updatedAt: Date.now() } : e
  );
  commit(next);
}

/** Remove confirmed/settled orders from the local outbox and return any removed entries. */
export function dequeuePendingOrders(orderIds: string[]): PendingOrderOutboxEntry[] {
  if (!orderIds.length || !activeScope) return [];
  ensureHydrated();
  const drop = new Set(orderIds);
  const removed: PendingOrderOutboxEntry[] = [];
  const kept: PendingOrderOutboxEntry[] = [];
  for (const e of cache) {
    if (drop.has(e.orderId)) removed.push(e);
    else kept.push(e);
  }
  if (removed.length > 0) {
    commit(kept);
  }
  return removed;
}

/** Record a transient network/server failure on queued orders so retry backoff and UX reflect it. */
export function recordPendingOrderSyncFailure(orderIds: string[], errorMessage: string): number {
  if (!orderIds.length || !activeScope) return 1;
  ensureHydrated();
  const hit = new Set(orderIds);
  const now = Date.now();
  let maxAttempts = 1;
  let changed = false;
  const next = cache.map((e) => {
    if (!hit.has(e.orderId)) return e;
    changed = true;
    const attempts = Math.min(20, e.attempts + 1);
    if (attempts > maxAttempts) maxAttempts = attempts;
    return {
      ...e,
      attempts,
      lastAttemptAt: now,
      lastError: errorMessage.slice(0, 220),
      updatedAt: now
    };
  });
  if (changed) commit(next);
  return maxAttempts;
}

/**
 * Reconcile authoritative server orders with any locally queued unsynced pending orders:
 * - Never drops a local `'create'` pending order that hasn't reached the server yet.
 * - Preserves a local `'update'` (e.g. offline cancel) while the server order is still `'pending'`.
 * - Automatically dequeues outbox entries that the server has already accepted or moved past `'pending'`.
 */
export function mergeOrdersWithPendingOutbox(
  serverOrders: CustomerOrder[],
  customerNumber: string | null | undefined
): { merged: CustomerOrder[]; stillQueuedIds: string[] } {
  const scope = customerNumber ? String(customerNumber).trim() : '';
  if (!scope) {
    return { merged: serverOrders, stillQueuedIds: [] };
  }
  const outbox = scope === activeScope ? getPendingOrderOutboxSnapshot() : readPendingOrderOutboxForScope(scope);
  if (outbox.length === 0) {
    return { merged: serverOrders, stillQueuedIds: [] };
  }

  const serverById = new Map<string, CustomerOrder>();
  for (const ord of serverOrders) {
    if (ord?.id) serverById.set(ord.id, ord);
  }

  const toDequeue: string[] = [];
  const stillQueuedIds: string[] = [];
  const overrideById = new Map<string, CustomerOrder>();
  const prepended: CustomerOrder[] = [];

  for (const entry of outbox) {
    const serverOrd = serverById.get(entry.orderId);
    if (!serverOrd) {
      if (entry.kind === 'create') {
        prepended.push(entry.order);
        stillQueuedIds.push(entry.orderId);
      } else {
        // Server no longer has the order (expired/purged): safe to drop stale update
        toDequeue.push(entry.orderId);
      }
      continue;
    }

    if (entry.kind === 'create') {
      // Server already persisted this order! Keep any local cancel if local status diverged while server is still pending
      if (entry.order.status === 'cancelled' && serverOrd.status === 'pending') {
        overrideById.set(entry.orderId, entry.order);
        stillQueuedIds.push(entry.orderId);
      } else {
        toDequeue.push(entry.orderId);
      }
    } else {
      // kind === 'update'
      if (serverOrd.status !== 'pending' || JSON.stringify(serverOrd) === JSON.stringify(entry.order)) {
        toDequeue.push(entry.orderId);
      } else {
        overrideById.set(entry.orderId, entry.order);
        stillQueuedIds.push(entry.orderId);
      }
    }
  }

  if (toDequeue.length > 0 && scope === activeScope) {
    dequeuePendingOrders(toDequeue);
  }

  const mergedServer = serverOrders.map((ord) => overrideById.get(ord.id) ?? ord);
  return {
    merged: prepended.length > 0 ? [...prepended, ...mergedServer] : mergedServer,
    stillQueuedIds
  };
}

/** Flush in-memory outbox cache to localStorage immediately (used on pagehide/beforeunload). */
export function flushPendingOrderOutbox(): void {
  if (!activeScope || cache.length === 0) return;
  writeOutboxToStorage(activeScope, cache);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (!activeScope) return;
    if (e.key === primaryKey(activeScope) || e.key === backupKey(activeScope)) {
      cache = readPendingOrderOutboxForScope(activeScope);
      hydratedScope = activeScope;
      emit();
    }
  });
  window.addEventListener('pagehide', flushPendingOrderOutbox);
  window.addEventListener('beforeunload', flushPendingOrderOutbox);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushPendingOrderOutbox();
    }
  });
}
