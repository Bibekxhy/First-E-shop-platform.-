import type { CustomerOrder, OrderItem, OrderStatus } from '../types/store';
import { orderDeliveryCharge } from './delivery';

export interface BatchOrderItemRef {
  orderId: string;
  orderNumber?: number;
  orderToken?: string;
  orderStatus: OrderStatus;
  itemIndex: number;
  item: OrderItem;
}

export interface OrderBatch {
  key: string;
  customerKey: string;
  stageKey: string;
  leadOrder: CustomerOrder;
  orders: CustomerOrder[];
  orderIds: string[];
  orderNumbers: (number | string)[];
  status: OrderStatus;
  isPacking: boolean;
  isStockPending: boolean;
  isOutOfStockRejected: boolean;
  assignedRider?: string;
  items: BatchOrderItemRef[];
  activeItemsCount: number;
  oosItemsCount: number;
  productsTotal: number;
  promoDiscount: number;
  promoCodes: string[];
  deliveryCharge: number;
  toPay: number;
  tokens: string[];
  earliestCreatedAt: string;
  latestCreatedAt: string;
}

export const orderStockPending = (o: Pick<CustomerOrder, 'status' | 'rejectReason' | 'stockHold'>): boolean =>
  o.status === 'rejected' && o.rejectReason === 'out_of_stock' && !!o.stockHold && !o.stockHold.restockedAt;

export const customerIdentityKey = (
  o: Pick<CustomerOrder, 'id' | 'customerNumber' | 'phone'>
): string => {
  const num = (o.customerNumber || '').trim().toLowerCase();
  if (num) return `c:${num}`;
  const digits = (o.phone || '').replace(/\D/g, '');
  if (digits) return `p:${digits}`;
  const phoneRaw = (o.phone || '').trim().toLowerCase();
  if (phoneRaw) return `p:${phoneRaw}`;
  return `o:${o.id}`;
};

export const orderStageKey = (
  o: Pick<CustomerOrder, 'status' | 'packingAt' | 'rejectReason' | 'stockHold' | 'assignedRider'>
): string => {
  if (orderStockPending(o)) return 'stock_pending';
  if (o.status === 'rejected' && o.rejectReason === 'out_of_stock') return 'rejected_oos';
  if (o.status === 'accepted' && o.packingAt) return 'packing';
  if (o.status === 'out_for_delivery') {
    return `out_for_delivery:${(o.assignedRider || '').trim()}`;
  }
  return o.status || 'pending';
};

export const orderActiveProductsTotal = (
  o: Pick<CustomerOrder, 'items' | 'totalPrice' | 'promoDiscount'> | null | undefined
): number => {
  if (!o) return 0;
  const items = Array.isArray(o.items) ? o.items : [];
  if (items.length === 0) return Math.max(0, Number(o.totalPrice) || 0);
  const gross = items.reduce(
    (sum, it) => (it?.outOfStock ? sum : sum + (Number(it.price) || 0) * (Number(it.quantity) || 1)),
    0
  );
  const disc = Math.min(gross, Math.max(0, Number(o.promoDiscount) || 0));
  return Math.max(0, gross - disc);
};

/**
 * Delivery fee is charged ONCE per combined same-customer batch.
 * Uses the highest active delivery fee configured on any order in the batch so
 * cancelling one order never wipes out the fee on remaining orders, unless a
 * free-delivery promo applies to any active order in the batch.
 */
export const computeBatchDeliveryCharge = (orders: CustomerOrder[]): number => {
  if (!orders.length) return 0;
  const isAllHalted = orders.every(
    (o) => o.status === 'cancelled' || o.status === 'rejected' || o.status === 'returned'
  );
  if (!isAllHalted) {
    const hasAnyActiveItem = orders.some((o) =>
      Array.isArray(o.items) ? o.items.some((it) => !it?.outOfStock) : (Number(o.totalPrice) || 0) > 0
    );
    if (!hasAnyActiveItem) return 0;
  }
  const hasFreeDeliveryPromo = orders.some(
    (o) => o.promoFreeDelivery === true && (Array.isArray(o.items) ? o.items.some((it) => !it?.outOfStock) : true)
  );
  if (hasFreeDeliveryPromo) return 0;
  let maxFee = 0;
  for (const o of orders) {
    const fee = orderDeliveryCharge(o);
    if (fee > maxFee) maxFee = fee;
  }
  return maxFee;
};

export const batchToPay = (orders: CustomerOrder[]): number => {
  const products = orders.reduce((sum, o) => sum + orderActiveProductsTotal(o), 0);
  return products + computeBatchDeliveryCharge(orders);
};

export const groupOrdersIntoBatches = (orders: CustomerOrder[]): OrderBatch[] => {
  const buckets = new Map<string, CustomerOrder[]>();
  const orderedKeys: string[] = [];

  for (const order of orders) {
    const cKey = customerIdentityKey(order);
    const sKey = orderStageKey(order);
    const key = `${cKey}::${sKey}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
      orderedKeys.push(key);
    }
    list.push(order);
  }

  return orderedKeys.map((key) => {
    const batchOrders = buckets.get(key)!;
    const leadOrder = batchOrders[0];
    const items: BatchOrderItemRef[] = [];
    const tokenSet = new Set<string>();
    const orderNumbers: (number | string)[] = [];
    let activeItemsCount = 0;
    let oosItemsCount = 0;
    let productsTotal = 0;
    let promoDiscount = 0;
    const promoCodeSet = new Set<string>();
    let earliestMs = Infinity;
    let latestMs = -Infinity;
    let earliestCreatedAt = leadOrder.createdAt;
    let latestCreatedAt = leadOrder.createdAt;

    for (let oi = 0; oi < batchOrders.length; oi++) {
      const o = batchOrders[oi];
      orderNumbers.push(o.orderNumber ?? oi + 1);
      productsTotal += orderActiveProductsTotal(o);
      const oItemsForDisc = Array.isArray(o.items) ? o.items : [];
      const oGross = oItemsForDisc.reduce(
        (sum, it) => (it?.outOfStock ? sum : sum + (Number(it.price) || 0) * (Number(it.quantity) || 1)),
        0
      );
      promoDiscount += Math.min(oGross, Math.max(0, Number(o.promoDiscount) || 0));
      if (o.promoCode) promoCodeSet.add(String(o.promoCode));

      const t = o.createdAt ? Date.parse(o.createdAt) : NaN;
      if (Number.isFinite(t)) {
        if (t < earliestMs) {
          earliestMs = t;
          earliestCreatedAt = o.createdAt;
        }
        if (t > latestMs) {
          latestMs = t;
          latestCreatedAt = o.createdAt;
        }
      }

      const oItems = Array.isArray(o.items) ? o.items : [];
      const hasActiveInOrder = oItems.some((it) => !it?.outOfStock);
      if (hasActiveInOrder && o.orderToken) {
        tokenSet.add(o.orderToken);
      }

      for (let ii = 0; ii < oItems.length; ii++) {
        const it = oItems[ii];
        if (!it) continue;
        if (it.outOfStock) {
          oosItemsCount++;
        } else {
          activeItemsCount++;
          if (it.token) tokenSet.add(it.token);
        }
        items.push({
          orderId: o.id,
          orderNumber: o.orderNumber,
          orderToken: o.orderToken,
          orderStatus: o.status,
          itemIndex: ii,
          item: it
        });
      }
    }

    const deliveryCharge = computeBatchDeliveryCharge(batchOrders);
    const assignedRider = batchOrders.find((o) => Boolean(o.assignedRider))?.assignedRider;

    return {
      key,
      customerKey: customerIdentityKey(leadOrder),
      stageKey: orderStageKey(leadOrder),
      leadOrder,
      orders: batchOrders,
      orderIds: batchOrders.map((o) => o.id),
      orderNumbers,
      status: leadOrder.status,
      isPacking: batchOrders.some((o) => Boolean(o.packingAt)),
      isStockPending: batchOrders.some(orderStockPending),
      isOutOfStockRejected: batchOrders.every(
        (o) => o.status === 'rejected' && o.rejectReason === 'out_of_stock'
      ),
      assignedRider,
      items,
      activeItemsCount,
      oosItemsCount,
      productsTotal,
      promoDiscount,
      promoCodes: Array.from(promoCodeSet),
      deliveryCharge,
      toPay: productsTotal + deliveryCharge,
      tokens: Array.from(tokenSet),
      earliestCreatedAt,
      latestCreatedAt
    };
  });
};

export interface BatchPaymentSummary {
  allPaid: boolean;
  anyPaid: boolean;
  paidAmount: number;
  paidMethod?: string;
  paidMock?: boolean;
  paidRef?: string;
  providerRef?: string;
  unpaidPayableOrders: CustomerOrder[];
  unpaidAmount: number;
  pendingOrders: CustomerOrder[];
  reviewNote?: string;
}

export const summarizeBatchPayment = (orders: CustomerOrder[]): BatchPaymentSummary => {
  const paidOrders = orders.filter((o) => o.payment?.status === 'paid');
  const seenRefs = new Set<string>();
  let paidAmount = 0;
  let paidMethod: string | undefined;
  let paidMock = false;
  let paidRef: string | undefined;
  let providerRef: string | undefined;

  for (const o of paidOrders) {
    const p = o.payment!;
    const refKey = p.ref || o.id;
    if (!seenRefs.has(refKey)) {
      seenRefs.add(refKey);
      paidAmount += Number(p.amount) || 0;
    }
    if (!paidMethod) paidMethod = p.method;
    if (p.mock) paidMock = true;
    if (!paidRef) paidRef = p.ref;
    if (!providerRef && p.providerRef) providerRef = p.providerRef;
  }

  const unpaidPayableOrders = orders.filter(
    (o) =>
      o.payment?.status !== 'paid' &&
      (o.status === 'accepted' || o.status === 'out_for_delivery') &&
      orderActiveProductsTotal(o) > 0
  );

  const deliveryAlreadyPaid = paidOrders.some((o) => orderDeliveryCharge(o) > 0);
  const unpaidProducts = unpaidPayableOrders.reduce(
    (sum, o) => sum + orderActiveProductsTotal(o),
    0
  );
  const unpaidDelivery =
    unpaidPayableOrders.length > 0 && !deliveryAlreadyPaid
      ? computeBatchDeliveryCharge(unpaidPayableOrders)
      : 0;

  const pendingOrders = orders.filter((o) => o.payment?.status === 'pending');
  const reviewNote = pendingOrders.find((o) => o.payment?.review)?.payment?.review;

  return {
    allPaid: orders.length > 0 && paidOrders.length > 0 && unpaidPayableOrders.length === 0,
    anyPaid: paidOrders.length > 0,
    paidAmount,
    paidMethod,
    paidMock,
    paidRef,
    providerRef,
    unpaidPayableOrders,
    unpaidAmount: unpaidProducts + unpaidDelivery,
    pendingOrders,
    reviewNote
  };
};
