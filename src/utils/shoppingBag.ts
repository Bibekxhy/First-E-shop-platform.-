import { useSyncExternalStore } from 'react';
import { shopWhatsAppNumber } from './whatsapp';
import { getCachedProductShareCode } from './productShareCode';
import { effectiveStockLimit, type CategorySale } from './pricing';
import { safeWriteLocalStorage } from './pendingOrderQueue';
import type { OrderItem, ProductGroup, ProductItem } from '../types/store';

export const SHOPPING_BAG_STORAGE_KEY = 'np_shopping_bag_v1';
export const SHOPPING_BAG_PROMO_DRAFT_KEY = 'np_shopping_bag_promo_v1';
export const MAX_BAG_ENTRIES = 30;
export const MAX_BAG_ITEM_QTY = 20;
const PROMO_DRAFT_TTL_MS = 30 * 60 * 1000;

export interface SavedBagPromoDraft {
  code: string;
  label: string;
  promoDiscount: number;
  freeDelivery: boolean;
  subtotalPrice: number;
  bagSignature: string;
  savedAt: number;
}

interface BagStorageEnvelope {
  v: 2;
  updatedAt: number;
  items: BagEntry[];
}

export interface BagEntry {
  key: string;
  productId: string;
  name: string;
  imageUrl: string;
  unitPrice: number;
  quantity: number;
  selectedSize?: string;
  category?: string;
  comboPartId?: string;
  comboPartName?: string;
  addedAt: number;
}

export interface ResolvedBagEntry extends BagEntry {
  liveProduct: ProductItem | null;
  liveUnitPrice: number;
  liveOriginalPrice: number;
  onSale: boolean;
  percentOff: number;
  isOutOfStock: boolean;
  isMissing: boolean;
  availableStock: number | null;
  lineTotal: number;
}

export type AddToBagInput = Omit<BagEntry, 'key' | 'addedAt'>;

type Listener = () => void;

const EMPTY_SNAPSHOT: BagEntry[] = [];
const listeners = new Set<Listener>();
let activeCustomerScope: string | null = null;
let cache: BagEntry[] = EMPTY_SNAPSHOT;
let hydratedScope: string | null = null;

function storageKeyForScope(scope: string): string {
  return `${SHOPPING_BAG_STORAGE_KEY}:${scope}`;
}

function backupStorageKeyForScope(scope: string): string {
  return `${SHOPPING_BAG_STORAGE_KEY}:${scope}:bak`;
}

function promoDraftKeyForScope(scope: string): string {
  return `${SHOPPING_BAG_PROMO_DRAFT_KEY}:${scope}`;
}

export function makeBagEntryKey(
  productId: string,
  selectedSize?: string,
  comboPartId?: string
): string {
  return `${String(productId || '').trim()}|${String(selectedSize || '').trim()}|${String(comboPartId || '').trim()}`;
}

function sanitizeQty(raw: unknown): number {
  const n = Math.floor(Number(raw) || 0);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_BAG_ITEM_QTY, n);
}

function sanitizeEntry(raw: unknown): BagEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const productId = String(r.productId || '').trim();
  if (!productId) return null;
  const selectedSize = r.selectedSize ? String(r.selectedSize).trim() : undefined;
  const comboPartId = r.comboPartId ? String(r.comboPartId).trim() : undefined;
  const comboPartName = r.comboPartName ? String(r.comboPartName).trim() : undefined;
  const key = makeBagEntryKey(productId, selectedSize, comboPartId);
  const name = String(r.name || 'Product').trim().slice(0, 140) || 'Product';
  const imageUrl = String(r.imageUrl || '').trim();
  const unitPrice = Math.max(0, Math.round(Number(r.unitPrice) || 0));
  const quantity = sanitizeQty(r.quantity);
  const category = r.category ? String(r.category).trim() : undefined;
  const addedAt = Number.isFinite(Number(r.addedAt)) ? Number(r.addedAt) : Date.now();
  return {
    key,
    productId,
    name,
    imageUrl,
    unitPrice,
    quantity,
    ...(selectedSize ? { selectedSize } : {}),
    ...(category ? { category } : {}),
    ...(comboPartId ? { comboPartId } : {}),
    ...(comboPartName ? { comboPartName } : {}),
    addedAt
  };
}

function parseBagPayload(raw: string | null): BagEntry[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as BagStorageEnvelope).items)
      ? (parsed as BagStorageEnvelope).items
      : null;
    if (!list) return null;
    const out: BagEntry[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      const clean = sanitizeEntry(item);
      if (!clean || seen.has(clean.key)) continue;
      seen.add(clean.key);
      out.push(clean);
      if (out.length >= MAX_BAG_ENTRIES) break;
    }
    return out;
  } catch {
    return null;
  }
}

function writeBagToStorage(scope: string, items: BagEntry[]): void {
  if (typeof window === 'undefined') return;
  const key = storageKeyForScope(scope);
  const bakKey = backupStorageKeyForScope(scope);
  if (items.length === 0) {
    try {
      window.localStorage.removeItem(key);
      window.localStorage.removeItem(bakKey);
    } catch {
      /* ignore */
    }
    return;
  }
  const serialized = JSON.stringify({
    v: 2,
    updatedAt: Date.now(),
    items
  } satisfies BagStorageEnvelope);
  safeWriteLocalStorage(key, serialized);
  try {
    window.localStorage.setItem(bakKey, serialized);
  } catch {
    /* backup key is best-effort */
  }
}

function readFromStorage(scope: string | null): BagEntry[] {
  if (typeof window === 'undefined' || !scope) return EMPTY_SNAPSHOT;
  try {
    const primary = parseBagPayload(window.localStorage.getItem(storageKeyForScope(scope)));
    if (primary !== null) {
      return primary.length > 0 ? primary : EMPTY_SNAPSHOT;
    }
    const backup = parseBagPayload(window.localStorage.getItem(backupStorageKeyForScope(scope)));
    if (backup !== null) {
      // Auto-repair corrupted/missing primary bag key from shadow backup
      writeBagToStorage(scope, backup);
      return backup.length > 0 ? backup : EMPTY_SNAPSHOT;
    }
    return EMPTY_SNAPSHOT;
  } catch {
    return EMPTY_SNAPSHOT;
  }
}

function ensureHydrated(): void {
  if (!activeCustomerScope) {
    cache = EMPTY_SNAPSHOT;
    hydratedScope = null;
    return;
  }
  if (hydratedScope === activeCustomerScope) return;
  hydratedScope = activeCustomerScope;
  cache = readFromStorage(activeCustomerScope);
}

function persist(next: BagEntry[]): void {
  if (!activeCustomerScope) {
    cache = EMPTY_SNAPSHOT;
    hydratedScope = null;
    return;
  }
  cache = next.length > 0 ? next : EMPTY_SNAPSHOT;
  hydratedScope = activeCustomerScope;
  writeBagToStorage(activeCustomerScope, cache);
  listeners.forEach((fn) => fn());
}

export function flushShoppingBag(): void {
  if (!activeCustomerScope || cache.length === 0) return;
  writeBagToStorage(activeCustomerScope, cache);
}

export function getSavedBagPromoDraft(expectedBagSignature: string): SavedBagPromoDraft | null {
  if (typeof window === 'undefined' || !activeCustomerScope || !expectedBagSignature) return null;
  try {
    const raw = window.localStorage.getItem(promoDraftKeyForScope(activeCustomerScope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedBagPromoDraft> | null;
    if (!parsed || typeof parsed !== 'object' || !parsed.code) return null;
    const savedAt = Number(parsed.savedAt) || 0;
    if (Date.now() - savedAt > PROMO_DRAFT_TTL_MS || parsed.bagSignature !== expectedBagSignature) {
      window.localStorage.removeItem(promoDraftKeyForScope(activeCustomerScope));
      return null;
    }
    return {
      code: String(parsed.code),
      label: String(parsed.label || parsed.code),
      promoDiscount: Math.max(0, Math.round(Number(parsed.promoDiscount) || 0)),
      freeDelivery: Boolean(parsed.freeDelivery),
      subtotalPrice: Math.max(0, Math.round(Number(parsed.subtotalPrice) || 0)),
      bagSignature: String(parsed.bagSignature),
      savedAt
    };
  } catch {
    return null;
  }
}

export function saveBagPromoDraft(draft: Omit<SavedBagPromoDraft, 'savedAt'> | null): void {
  if (typeof window === 'undefined' || !activeCustomerScope) return;
  const key = promoDraftKeyForScope(activeCustomerScope);
  if (!draft) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
    return;
  }
  const payload: SavedBagPromoDraft = { ...draft, savedAt: Date.now() };
  safeWriteLocalStorage(key, JSON.stringify(payload));
}

export function clearBagPromoDraft(): void {
  saveBagPromoDraft(null);
}

/**
 * Bind the shopping bag strictly to the currently verified customer account.
 * Passing null (homepage guest, signed-out, owner, or manager) immediately clears
 * the in-memory snapshot and blocks all bag mutations.
 */
export function setShoppingBagScope(customerNumber: string | null | undefined): void {
  const nextScope = customerNumber ? String(customerNumber).trim() || null : null;
  // Clean up any legacy unauthenticated global bag key so guest items never leak into accounts
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(SHOPPING_BAG_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
  if (nextScope === activeCustomerScope) {
    if (!nextScope && cache !== EMPTY_SNAPSHOT) {
      cache = EMPTY_SNAPSHOT;
      hydratedScope = null;
      listeners.forEach((fn) => fn());
    }
    return;
  }
  activeCustomerScope = nextScope;
  hydratedScope = nextScope;
  cache = nextScope ? readFromStorage(nextScope) : EMPTY_SNAPSHOT;
  listeners.forEach((fn) => fn());
}

export function getShoppingBagScope(): string | null {
  return activeCustomerScope;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (!activeCustomerScope) return;
    if (
      e.key === storageKeyForScope(activeCustomerScope) ||
      e.key === backupStorageKeyForScope(activeCustomerScope)
    ) {
      cache = readFromStorage(activeCustomerScope);
      hydratedScope = activeCustomerScope;
      listeners.forEach((fn) => fn());
    }
  });
  window.addEventListener('pagehide', flushShoppingBag);
  window.addEventListener('beforeunload', flushShoppingBag);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushShoppingBag();
    }
  });
}

export function getBagSnapshot(): BagEntry[] {
  ensureHydrated();
  return cache;
}

export function getBagServerSnapshot(): BagEntry[] {
  return EMPTY_SNAPSHOT;
}

export function subscribeBag(listener: Listener): () => void {
  ensureHydrated();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useShoppingBag(): BagEntry[] {
  return useSyncExternalStore(subscribeBag, getBagSnapshot, getBagServerSnapshot);
}

export function getBagTotalCount(items: readonly BagEntry[] = getBagSnapshot()): number {
  let total = 0;
  for (const it of items) {
    total += Math.max(1, Number(it.quantity) || 1);
  }
  return total;
}

export function addManyToBag(inputs: AddToBagInput[]): { addedUnits: number; totalCount: number; capped: boolean } {
  if (!activeCustomerScope) {
    return { addedUnits: 0, totalCount: 0, capped: false };
  }
  ensureHydrated();
  let next = [...cache];
  let addedUnits = 0;
  let capped = false;
  const now = Date.now();

  for (const rawInput of inputs) {
    const clean = sanitizeEntry({ ...rawInput, addedAt: now });
    if (!clean) continue;
    const idx = next.findIndex((e) => e.key === clean.key);
    if (idx >= 0) {
      const existing = next[idx];
      const mergedQty = Math.min(MAX_BAG_ITEM_QTY, existing.quantity + clean.quantity);
      if (mergedQty < existing.quantity + clean.quantity) capped = true;
      addedUnits += Math.max(0, mergedQty - existing.quantity);
      next[idx] = {
        ...existing,
        name: clean.name || existing.name,
        imageUrl: clean.imageUrl || existing.imageUrl,
        unitPrice: clean.unitPrice || existing.unitPrice,
        quantity: mergedQty
      };
    } else if (next.length < MAX_BAG_ENTRIES) {
      next = [clean, ...next];
      addedUnits += clean.quantity;
    } else {
      capped = true;
    }
  }

  persist(next);
  return { addedUnits, totalCount: getBagTotalCount(next), capped };
}

export function addToBag(input: AddToBagInput): { addedUnits: number; totalCount: number; capped: boolean } {
  return addManyToBag([input]);
}

export function updateBagItemQty(key: string, nextQty: number): void {
  if (!activeCustomerScope) return;
  ensureHydrated();
  const safeQty = Math.floor(Number(nextQty) || 0);
  if (safeQty <= 0) {
    removeFromBag(key);
    return;
  }
  const clamped = Math.min(MAX_BAG_ITEM_QTY, safeQty);
  const next = cache.map((e) => (e.key === key ? { ...e, quantity: clamped } : e));
  persist(next);
}

export function removeFromBag(key: string): void {
  if (!activeCustomerScope) return;
  ensureHydrated();
  const next = cache.filter((e) => e.key !== key);
  if (next.length !== cache.length) persist(next);
}

export function removeBagKeys(keys: string[]): void {
  if (!activeCustomerScope) return;
  ensureHydrated();
  const drop = new Set(keys);
  const next = cache.filter((e) => !drop.has(e.key));
  if (next.length !== cache.length) persist(next);
}

export function clearBag(): void {
  if (!activeCustomerScope) return;
  ensureHydrated();
  if (cache.length > 0) persist([]);
}

/** Resolves each bag entry against live catalog products & pricing rules. */
export function resolveBagEntries(
  entries: BagEntry[],
  groups: ProductGroup[],
  getPriceInfo: (product: { id?: string; price: number; category?: string; subcategory?: string; gender?: string }) => {
    price: number;
    onSale: boolean;
    percentOff: number;
    savings: number;
  },
  categorySale?: CategorySale
): ResolvedBagEntry[] {
  const byId = new Map<string, { item: ProductItem; group: ProductGroup }>();
  for (const g of groups || []) {
    for (const it of g.items || []) {
      if (it?.id) byId.set(String(it.id).trim(), { item: it, group: g });
    }
  }

  return entries.map((entry) => {
    const hit = byId.get(String(entry.productId).trim());
    if (!hit) {
      const price = Math.max(0, Math.round(Number(entry.unitPrice) || 0));
      return {
        ...entry,
        liveProduct: null,
        liveUnitPrice: price,
        liveOriginalPrice: price,
        onSale: false,
        percentOff: 0,
        isOutOfStock: true,
        isMissing: true,
        availableStock: 0,
        lineTotal: price * entry.quantity
      };
    }

    const liveProduct = hit.item;
    const cat = liveProduct.category || hit.group.category;
    const sub = liveProduct.subcategory || hit.group.subcategory;
    const gender = liveProduct.gender || hit.group.gender;

    let basePrice = Math.max(0, Math.round(Number(liveProduct.price) || 0));
    let resolvedImage = entry.imageUrl || liveProduct.imageUrl;
    let resolvedName = entry.name || liveProduct.name;
    let partMissing = false;

    if (entry.comboPartId) {
      const part = Array.isArray(liveProduct.comboParts)
        ? liveProduct.comboParts.find((p) => String(p?.id) === String(entry.comboPartId))
        : undefined;
      if (part) {
        basePrice = Math.max(0, Math.round(Number(part.price) || 0));
        resolvedImage = part.imageUrl || resolvedImage;
        resolvedName = `${liveProduct.name} — ${part.name?.trim() || entry.comboPartName || 'Piece'}`;
      } else {
        partMissing = true;
      }
    }

    // Match server pricing rules (orderssync.ts & promos.ts): always pass productId + subcategory
    const info = getPriceInfo({
      id: liveProduct.id,
      price: basePrice,
      category: cat,
      subcategory: sub,
      gender
    });

    const availableStock = effectiveStockLimit(liveProduct, categorySale);
    const isOutOfStock = Boolean(
      liveProduct.isOutOfStock || partMissing || (availableStock !== null && availableStock <= 0)
    );
    const liveUnitPrice = Math.max(0, Math.round(Number(info.price) || basePrice));
    const effectiveQty =
      availableStock !== null && availableStock > 0
        ? Math.min(entry.quantity, availableStock)
        : entry.quantity;

    return {
      ...entry,
      name: resolvedName,
      imageUrl: resolvedImage,
      liveProduct,
      liveUnitPrice,
      liveOriginalPrice: basePrice,
      onSale: Boolean(info.onSale && liveUnitPrice < basePrice),
      percentOff: info.percentOff || 0,
      isOutOfStock,
      isMissing: partMissing,
      availableStock,
      lineTotal: liveUnitPrice * effectiveQty
    };
  });
}

export function bagEntryToOrderItem(entry: ResolvedBagEntry): OrderItem {
  const safeQty =
    entry.availableStock !== null && entry.availableStock > 0
      ? Math.min(entry.quantity, entry.availableStock)
      : entry.quantity;
  return {
    productId: entry.productId,
    name: entry.name,
    imageUrl: entry.imageUrl,
    // Pass base catalog price so placeOrder() applies active discounts once (matching OrderConfirmModal)
    price: entry.liveOriginalPrice,
    quantity: Math.max(1, safeQty),
    ...(entry.selectedSize ? { selectedSize: entry.selectedSize } : {}),
    ...(entry.category ? { category: entry.category } : {}),
    ...(entry.comboPartId ? { comboPartId: entry.comboPartId } : {}),
    ...(entry.comboPartName ? { comboPartName: entry.comboPartName } : {})
  };
}

export function buildBagWhatsAppLink(opts: {
  settings: { whatsapp?: string; phone?: string; shopName?: string } | undefined;
  entries: ResolvedBagEntry[];
  subtotal: number;
  deliveryFee: number;
  customerName?: string;
  promoCode?: string;
  promoDiscount?: number;
  promoFreeDelivery?: boolean;
}): string {
  const num = shopWhatsAppNumber(opts.settings);
  const shop = String(opts.settings?.shopName || 'Shop').trim();
  const senderName = String(opts.customerName || '').trim() || 'Guest';
  const lines: string[] = [
    `Hello ${shop}, I am ${senderName}. I would like to order these items:`,
    ''
  ];

  const selectedCodes: string[] = [];
  const seenCodes = new Set<string>();
  opts.entries.forEach((it, idx) => {
    const sizeBit = it.selectedSize ? ` · Size: ${it.selectedSize}` : '';
    const itemCode = getCachedProductShareCode(it.liveProduct || { id: it.productId });
    const codeBit = itemCode ? ` · Code: ${itemCode}` : '';
    if (itemCode && !seenCodes.has(itemCode)) {
      seenCodes.add(itemCode);
      selectedCodes.push(itemCode);
    }
    lines.push(`${idx + 1}. ${it.name}${sizeBit}${codeBit}`);
    lines.push(`   Qty: ${it.quantity} × Rs. ${it.liveUnitPrice.toLocaleString('en-US')} = Rs. ${it.lineTotal.toLocaleString('en-US')}`);
  });

  if (selectedCodes.length > 0) {
    lines.push('');
    lines.push(`Product Codes (${selectedCodes.length}):\n\`\`\`${selectedCodes.join(', ')}\`\`\``);
  }

  const discount = Math.min(opts.subtotal, Math.max(0, Math.round(Number(opts.promoDiscount) || 0)));
  const effDelivery = opts.promoFreeDelivery ? 0 : opts.deliveryFee;
  const total = Math.max(0, opts.subtotal - discount) + effDelivery;

  lines.push('');
  lines.push(`Subtotal: Rs. ${opts.subtotal.toLocaleString('en-US')}`);
  if (opts.promoCode) {
    lines.push(
      `Promo (${opts.promoCode}): ${discount > 0 ? `-Rs. ${discount.toLocaleString('en-US')}` : 'Free Delivery'}`
    );
  }
  lines.push(`Delivery: ${effDelivery > 0 ? `Rs. ${effDelivery.toLocaleString('en-US')}` : 'Free'}`);
  lines.push(`Total: Rs. ${total.toLocaleString('en-US')}`);

  return `https://wa.me/${num}?text=${encodeURIComponent(lines.join('\n'))}`;
}
