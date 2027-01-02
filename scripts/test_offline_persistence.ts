import assert from 'node:assert/strict';

// Minimal localStorage + window/document mock with configurable quota simulation
class MockStorage {
  private map = new Map<string, string>();
  public failUntilEvictedKey: string | null = null;

  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    if (this.failUntilEvictedKey && this.map.has(this.failUntilEvictedKey)) {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
  has(key: string): boolean {
    return this.map.has(key);
  }
}

const mockStorage = new MockStorage();
const listeners = new Map<string, Set<(...args: unknown[]) => void>>();

(globalThis as Record<string, unknown>).window = {
  localStorage: mockStorage,
  addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
    if (!listeners.has(ev)) listeners.set(ev, new Set());
    listeners.get(ev)!.add(fn);
  },
  removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
    listeners.get(ev)?.delete(fn);
  }
};
(globalThis as Record<string, unknown>).document = {
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {}
};

async function run() {
  const bag = await import('../src/utils/shoppingBag');
  const queue = await import('../src/utils/pendingOrderQueue');

  // 1. Shopping bag shadow backup recovery when primary key is corrupted
  bag.setShoppingBagScope('C100');
  bag.addToBag({
    productId: 'p-1',
    name: 'Classic Hoodie',
    imageUrl: '/api/img/hoodie.webp',
    unitPrice: 1850,
    quantity: 2,
    selectedSize: 'L'
  });
  assert.equal(bag.getBagSnapshot().length, 1);
  // Corrupt primary key, force re-hydration from :bak
  mockStorage.setItem('np_shopping_bag_v1:C100', '{corrupted-json');
  bag.setShoppingBagScope(null);
  bag.setShoppingBagScope('C100');
  assert.equal(bag.getBagSnapshot().length, 1);
  assert.equal(bag.getBagSnapshot()[0].productId, 'p-1');
  assert.equal(bag.getBagSnapshot()[0].quantity, 2);
  // Primary key should have been repaired automatically
  assert.ok(mockStorage.getItem('np_shopping_bag_v1:C100')?.includes('"v":2'));

  // 2. QuotaExceededError recovery evicts regenerable catalog cache so bag/outbox writes succeed
  mockStorage.setItem('np_store_groups_v1', 'LARGE_CACHE_BLOB');
  mockStorage.failUntilEvictedKey = 'np_store_groups_v1';
  bag.addToBag({
    productId: 'p-2',
    name: 'Denim Jacket',
    imageUrl: '/api/img/jacket.webp',
    unitPrice: 3200,
    quantity: 1,
    selectedSize: 'M'
  });
  assert.equal(mockStorage.has('np_store_groups_v1'), false, 'Low-priority catalog cache should be evicted on quota pressure');
  assert.equal(bag.getBagSnapshot().length, 2);
  mockStorage.failUntilEvictedKey = null;

  // 3. Bag promo draft persistence & signature mismatch invalidation
  bag.saveBagPromoDraft({
    code: 'SAVE10',
    label: '10% Off',
    promoDiscount: 320,
    freeDelivery: false,
    subtotalPrice: 3200,
    bagSignature: 'sig-abc'
  });
  assert.equal(bag.getSavedBagPromoDraft('sig-abc')?.code, 'SAVE10');
  assert.equal(bag.getSavedBagPromoDraft('sig-changed'), null);

  // 4. Pending-order outbox survives reload, resists destructive server overwrite, and supports bag rollback
  queue.setPendingOrderOutboxScope('C100');
  const offlineOrder: any = {
    id: 'ord-offline-1',
    orderNumber: 9,
    customerNumber: 'C100',
    customerName: 'Test Buyer',
    phone: '9800000000',
    district: 'Kathmandu',
    municipality: 'Kathmandu',
    items: [{ productId: 'p-1', name: 'Classic Hoodie', imageUrl: '/api/img/hoodie.webp', price: 1850, quantity: 2 }],
    totalPrice: 3700,
    deliveryCharge: 100,
    status: 'pending',
    orderToken: '123456A',
    createdAt: new Date().toISOString()
  };
  queue.enqueuePendingOrder(offlineOrder, 'create');
  queue.attachOutboxBagRollback('ord-offline-1', [
    { productId: 'p-1', name: 'Classic Hoodie', imageUrl: '/api/img/hoodie.webp', unitPrice: 1850, quantity: 2 }
  ]);
  // Simulate reload with corrupted primary outbox key -> recovers from :bak
  mockStorage.setItem('np_pending_order_outbox_v1:C100', 'NOT_JSON');
  queue.setPendingOrderOutboxScope(null);
  queue.setPendingOrderOutboxScope('C100');
  assert.equal(queue.getPendingOrderOutboxSnapshot().length, 1);
  assert.equal(queue.getPendingOrderOutboxSnapshot()[0].bagRollbackEntries?.length, 1);

  // Server sync arrives BEFORE offlineOrder was uploaded -> must NOT delete offlineOrder
  const serverOrdersBeforeUpload: any[] = [{ ...offlineOrder, id: 'ord-server-old', orderNumber: 8 }];
  const mergedBefore = queue.mergeOrdersWithPendingOutbox(serverOrdersBeforeUpload, 'C100');
  assert.equal(mergedBefore.merged.length, 2);
  assert.equal(mergedBefore.merged[0].id, 'ord-offline-1');
  assert.deepEqual(mergedBefore.stillQueuedIds, ['ord-offline-1']);

  // Record transient network failure increments attempts
  const attempts = queue.recordPendingOrderSyncFailure(['ord-offline-1'], 'Waiting for internet connection');
  assert.equal(attempts, 1);
  assert.equal(queue.getPendingOrderOutboxSnapshot()[0].attempts, 1);

  // Server confirms order -> automatically dequeues from outbox
  const mergedAfterConfirm = queue.mergeOrdersWithPendingOutbox([offlineOrder, ...serverOrdersBeforeUpload], 'C100');
  assert.equal(mergedAfterConfirm.stillQueuedIds.length, 0);
  assert.equal(queue.getPendingOrderOutboxSnapshot().length, 0);

  // 5. Account scope isolation: customer C200 never sees C100 bag or outbox
  bag.setShoppingBagScope('C200');
  queue.setPendingOrderOutboxScope('C200');
  assert.equal(bag.getBagSnapshot().length, 0);
  assert.equal(queue.getPendingOrderOutboxSnapshot().length, 0);

  console.log('✔ Offline shopping bag & pending order persistence tests passed (5/5 checks).');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
