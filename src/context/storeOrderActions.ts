import type React from 'react';
import type {
  CustomerOrder,
  CustomerProfile,
  OrderItem,
  OrderStatus,
  ProductGroup,
  StoreSettings
} from '../types/store';
import { generateUniqueProductToken } from '../utils/token';
import { playOrderPlacedSound } from '../utils/orderSound';
import { getClientSessionToken } from '../utils/authSessionToken';
import { enqueuePendingOrder } from '../utils/pendingOrderQueue';
import type {
  AppliedPromoSummary,
  InboxMessage,
  PromoCheckResponse,
  StoreContextType
} from './storeTypes';

const ORDER_GAP_MS = 5 * 1000;

export interface OrderActionDeps {
  groups: ProductGroup[];
  orders: CustomerOrder[];
  settings: StoreSettings;
  currentCustomer: CustomerProfile | null;
  customerSessionOk: boolean;
  isOwnerLoggedIn: boolean;
  sessionToken: string | null;
  liveRef: React.MutableRefObject<{ orders: CustomerOrder[] }>;
  syncRef: React.MutableRefObject<{ ordersRev: number; mv: number; ov: number; gv: number; sv: number }>;
  syncHeaders: () => Record<string, string>;
  getEffectivePrice: StoreContextType['getEffectivePrice'];
  setOrders: React.Dispatch<React.SetStateAction<CustomerOrder[]>>;
  setCartPulseCount: React.Dispatch<React.SetStateAction<number>>;
  setIsCustomerAuthOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setInboxMessages: React.Dispatch<React.SetStateAction<InboxMessage[]>>;
}

interface StockApiBaseResponse {
  ok: boolean;
  error?: string;
  updatedOrder?: CustomerOrder;
}

export function createOrderActions(deps: OrderActionDeps) {
  const {
    groups,
    orders,
    settings,
    currentCustomer,
    customerSessionOk,
    isOwnerLoggedIn,
    sessionToken,
    liveRef,
    syncRef,
    syncHeaders,
    getEffectivePrice,
    setOrders,
    setCartPulseCount,
    setIsCustomerAuthOpen,
    setInboxMessages
  } = deps;

  const checkPromoCode: StoreContextType['checkPromoCode'] = async (
    code: string,
    opts
  ): Promise<PromoCheckResponse> => {
    try {
      const payload =
        'items' in opts
          ? { code, items: opts.items }
          : {
              code,
              productId: opts.productId,
              ...(opts.comboPartId ? { comboPartId: opts.comboPartId } : {}),
              quantity: opts.quantity
            };
      const res = await fetch('/api/promos/check', {
        method: 'POST',
        headers: syncHeaders(),
        credentials: 'include',
        body: JSON.stringify(payload)
      });
      const data = (await res.json().catch(() => null)) as (PromoCheckResponse & { error?: string }) | null;
      if (!res.ok) {
        return {
          ok: false,
          reason: data?.reason || data?.error || 'Could not validate this promo code right now.',
          alreadyUsed: Boolean(data?.alreadyUsed)
        };
      }
      return data && typeof data === 'object' ? data : { ok: false, reason: 'Could not validate promo code.' };
    } catch {
      return { ok: false, reason: 'Could not reach the shop server. Please check your connection.' };
    }
  };

  const placeOrder: StoreContextType['placeOrder'] = (
    itemOrItems: OrderItem | OrderItem[],
    promo?: AppliedPromoSummary
  ) => {
    if (isOwnerLoggedIn) {
      return { success: false, reason: 'owner_cannot_order' };
    }

    if (!currentCustomer || !customerSessionOk) {
      setIsCustomerAuthOpen(true);
      return { success: false, reason: 'not_logged_in' };
    }

    const rawItems = Array.isArray(itemOrItems) ? itemOrItems.filter(Boolean) : [itemOrItems];
    if (rawItems.length === 0) {
      return { success: false, reason: 'empty' };
    }

    const currentOrdersList: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : orders;

    // Generate brand new unique single-use product passkey/token (e.g. 122345F)
    const productToken = generateUniqueProductToken();

    const nextOrderNumber = currentOrdersList.length > 0 ? Math.max(...currentOrdersList.map((o) => o.orderNumber)) + 1 : 1;
    const newOrderId = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    // Apply store discount if active for every line item
    const itemsWithTokenAndDiscount: OrderItem[] = rawItems.map((it, idx) => {
      let orderedProduct: { id?: string; category?: string; gender?: string } | undefined;
      for (const g of groups) {
        const hit = (g.items || []).find((x) => x.id === it.productId);
        if (hit) {
          orderedProduct = { ...hit, category: hit.category || g.category, gender: hit.gender || g.gender };
          break;
        }
      }
      const finalPrice = getEffectivePrice(it.price, orderedProduct);
      return {
        ...it,
        price: finalPrice,
        token: idx === 0 ? productToken : generateUniqueProductToken()
      };
    });

    // Every order stands on its own (the shop never accepts items added to an order that was already sent), and
    // a customer waits 5 seconds between two orders so nobody sends many by accident.
    const lastMine = currentOrdersList
      .filter((o) => o.customerNumber === currentCustomer.customerNumber)
      .reduce((m, o) => Math.max(m, Date.parse(String(o.createdAt || '')) || 0), 0);
    const waitMs = lastMine + ORDER_GAP_MS - Date.now();
    if (lastMine > 0 && waitMs > 0 && waitMs <= ORDER_GAP_MS) {
      const secs = Math.ceil(waitMs / 1000);
      window.dispatchEvent(new CustomEvent('np-order-refused', { detail: { message: `${secs} second${secs === 1 ? '' : 's'} left`, until: Date.now() + waitMs } }));
      return { success: false, reason: 'wait' };
    }

    const grossSubtotal = itemsWithTokenAndDiscount.reduce(
      (sum, it) => sum + it.price * it.quantity,
      0
    );
    const appliedDiscount = promo?.promoCode
      ? Math.min(grossSubtotal, Math.max(0, Math.round(Number(promo.promoDiscount) || 0)))
      : 0;
    const finalTotal = Math.max(0, grossSubtotal - appliedDiscount);

    const newOrder: CustomerOrder = {
      id: newOrderId,
      orderNumber: nextOrderNumber,
      customerNumber: currentCustomer.customerNumber,
      customerName: currentCustomer.name,
      phone: currentCustomer.phone,
      district: currentCustomer.district,
      municipality: currentCustomer.municipality,
      wardNo: currentCustomer.wardNo,
      place: currentCustomer.place,
      pin: currentCustomer.pin,
      items: itemsWithTokenAndDiscount,
      ...(promo?.promoCode
        ? {
            subtotalPrice: promo.subtotalPrice ?? grossSubtotal,
            promoCode: promo.promoCode,
            promoDiscount: appliedDiscount,
            promoFreeDelivery: Boolean(promo.promoFreeDelivery)
          }
        : {}),
      totalPrice: finalTotal,
      deliveryCharge: promo?.promoFreeDelivery ? 0 : Math.max(0, Math.round(Number(settings.deliveryFee) || 0)),
      status: 'pending',
      orderToken: productToken,
      createdAt: new Date().toISOString()
    };

    // Persist synchronously to durable customer outbox so intermittent connectivity or instant refresh never loses this pending order
    enqueuePendingOrder(newOrder, 'create');

    const nextList = [newOrder, ...currentOrdersList];
    syncRef.current.ordersRev++;
    liveRef.current.orders = nextList;
    setOrders(nextList);
    setCartPulseCount((c) => c + 1);
    playOrderPlacedSound();
    return { success: true, orderId: newOrderId, token: productToken };
  };

  const cancelOrder: StoreContextType['cancelOrder'] = (orderId: string) => {
    const nowIso = new Date().toISOString();
    const base: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : orders;
    let updatedCustomerOrder: CustomerOrder | null = null;
    const next = base.map((o) => {
      if (o.id !== orderId) return o;
      const updated: CustomerOrder = { ...o, status: 'cancelled' as const, cancelledAt: o.cancelledAt || nowIso };
      if (!isOwnerLoggedIn && currentCustomer?.customerNumber && o.customerNumber === currentCustomer.customerNumber) {
        updatedCustomerOrder = updated;
      }
      return updated;
    });
    if (updatedCustomerOrder) {
      enqueuePendingOrder(updatedCustomerOrder, 'update');
    }
    syncRef.current.ordersRev++;
    liveRef.current.orders = next;
    setOrders(next);
  };

  const cancelOrderItem: StoreContextType['cancelOrderItem'] = (orderId: string, itemIndex: number) => {
    const nowIso = new Date().toISOString();
    const base: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : orders;
    let updatedCustomerOrder: CustomerOrder | null = null;
    const next = base.map((o) => {
      if (o.id !== orderId) return o;
      if (!o.items || o.items.length === 0) return o;
      const targetItem = o.items[itemIndex];
      if (!targetItem || targetItem.outOfStock) return o;
      const remainingItems = o.items.filter((_, idx) => idx !== itemIndex);
      const activeItems = remainingItems.filter((it) => !it.outOfStock);
      const newTotal = activeItems.reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.quantity) || 0), 0);
      let updated: CustomerOrder;
      if (activeItems.length === 0) {
        if (remainingItems.length === 0) {
          updated = {
            ...o,
            items: o.items,
            totalPrice: o.items.reduce((sum, it) => (it.outOfStock ? sum : sum + (Number(it.price) || 0) * (Number(it.quantity) || 0)), 0),
            status: 'cancelled' as const,
            cancelledAt: o.cancelledAt || nowIso
          };
        } else {
          updated = {
            ...o,
            items: remainingItems,
            totalPrice: 0,
            status: 'cancelled' as const,
            cancelledAt: o.cancelledAt || nowIso
          };
        }
      } else {
        const stillHasOrderToken = activeItems.some((it) => it.token && it.token === o.orderToken);
        const existingDisc = Math.min(newTotal, Math.max(0, Number(o.promoDiscount) || 0));
        updated = {
          ...o,
          items: remainingItems,
          orderToken: stillHasOrderToken ? o.orderToken : (activeItems[0]?.token || o.orderToken),
          ...(o.promoCode ? { subtotalPrice: newTotal, promoDiscount: existingDisc } : {}),
          totalPrice: Math.max(0, newTotal - existingDisc)
        };
      }
      if (!isOwnerLoggedIn && currentCustomer?.customerNumber && o.customerNumber === currentCustomer.customerNumber) {
        updatedCustomerOrder = updated;
      }
      return updated;
    });
    if (updatedCustomerOrder) {
      enqueuePendingOrder(updatedCustomerOrder, 'update');
    }
    syncRef.current.ordersRev++;
    liveRef.current.orders = next;
    setOrders(next);
  };

  const cancelAllOrders: StoreContextType['cancelAllOrders'] = () => {
    if (!currentCustomer?.customerNumber) return;
    const nowIso = new Date().toISOString();
    const base: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : orders;
    const updatedMine: CustomerOrder[] = [];
    const next = base.map((o) => {
      if (o.customerNumber === currentCustomer.customerNumber && o.status === 'pending') {
        const updated: CustomerOrder = { ...o, status: 'cancelled' as const, cancelledAt: o.cancelledAt || nowIso };
        updatedMine.push(updated);
        return updated;
      }
      return o;
    });
    if (!isOwnerLoggedIn) {
      for (const u of updatedMine) enqueuePendingOrder(u, 'update');
    }
    syncRef.current.ordersRev++;
    liveRef.current.orders = next;
    setOrders(next);
  };

  const markOrderDone: StoreContextType['markOrderDone'] = (orderId: string) => {
    const nowIso = new Date().toISOString();
    const base: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : orders;
    const updated = base.map((o) =>
      o.id === orderId
        ? { ...o, status: 'completed' as const, deliveredAt: o.deliveredAt || nowIso }
        : o
    );
    let num = 1;
    const next = updated.map((o) => {
      if (o.status === 'pending') {
        return { ...o, orderNumber: num++ };
      }
      return o;
    });
    syncRef.current.ordersRev++;
    liveRef.current.orders = next;
    setOrders(next);
  };

  const addOrderServiceNote: StoreContextType['addOrderServiceNote'] = (orderId: string, note: string) => {
    if (!note.trim()) return;
    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const formatted = `[${timeStr}] ${note.trim()}`;
    const base: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : orders;
    const next = base.map((o) => {
      if (o.id === orderId) {
        return {
          ...o,
          serviceNotes: [...(o.serviceNotes || []), formatted]
        };
      }
      return o;
    });
    syncRef.current.ordersRev++;
    liveRef.current.orders = next;
    setOrders(next);
  };

  const updateOrderStatus: StoreContextType['updateOrderStatus'] = (
    orderId: string,
    status: OrderStatus,
    riderName?: string
  ) => {
    const nowIso = new Date().toISOString();
    const base: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : orders;
    const next = base.map((o) => {
      if (o.id === orderId) {
        return {
          ...o,
          status,
          assignedRider: riderName ? riderName.trim() : o.assignedRider,
          deliveredAt: status === 'completed' ? (o.deliveredAt || nowIso) : o.deliveredAt,
          cancelledAt: status === 'cancelled' ? (o.cancelledAt || nowIso) : o.cancelledAt,
          rejectedAt: status === 'rejected' ? (o.rejectedAt || nowIso) : o.rejectedAt,
          returnedAt: status === 'returned' ? (o.returnedAt || nowIso) : o.returnedAt
        };
      }
      return o;
    });
    syncRef.current.ordersRev++;
    liveRef.current.orders = next;
    setOrders(next);
  };

  const batchUpdateOrderStatus: StoreContextType['batchUpdateOrderStatus'] = (
    orderIds: string[],
    status: OrderStatus,
    riderName?: string
  ) => {
    const nowIso = new Date().toISOString();
    const idSet = new Set(orderIds);
    const base: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : orders;
    const next = base.map((o) => {
      if (idSet.has(o.id)) {
        return {
          ...o,
          status,
          acceptedAt: status === 'accepted' ? (o.acceptedAt || nowIso) : o.acceptedAt,
          dispatchedAt: status === 'out_for_delivery' ? (o.dispatchedAt || nowIso) : o.dispatchedAt,
          assignedRider: riderName ? riderName.trim() : o.assignedRider,
          deliveredAt: status === 'completed' ? (o.deliveredAt || nowIso) : o.deliveredAt,
          cancelledAt: status === 'cancelled' ? (o.cancelledAt || nowIso) : o.cancelledAt,
          rejectedAt: status === 'rejected' ? (o.rejectedAt || nowIso) : o.rejectedAt,
          returnedAt: status === 'returned' ? (o.returnedAt || nowIso) : o.returnedAt
        };
      }
      return o;
    });
    syncRef.current.ordersRev++;
    liveRef.current.orders = next;
    setOrders(next);
  };

  const batchMarkOrderPacking: StoreContextType['batchMarkOrderPacking'] = (orderIds: string[]) => {
    const nowIso = new Date().toISOString();
    const idSet = new Set(orderIds);
    const base: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : orders;
    const next = base.map((o) => {
      if (idSet.has(o.id) && o.status === 'accepted') {
        return {
          ...o,
          packingAt: o.packingAt || nowIso
        };
      }
      return o;
    });
    syncRef.current.ordersRev++;
    liveRef.current.orders = next;
    setOrders(next);
  };

  const markInboxRead: StoreContextType['markInboxRead'] = (ids: string[]) => {
    const want = new Set(ids);
    const nowIso = new Date().toISOString();
    setInboxMessages((cur) => cur.map((m) => (want.has(m.id) && !m.readAt ? { ...m, readAt: nowIso } : m)));
    if (ids.length === 0) return;
    const tok = getClientSessionToken() || sessionToken;
    fetch('/api/messages/read', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(tok ? { Authorization: `Bearer ${tok}` } : {})
      },
      body: JSON.stringify({ ids })
    })
      .then(() => { syncRef.current.mv = -1; })
      .catch(() => { /* shown as read here; the next poll corrects it */ });
  };

  const stockCall = async <T extends StockApiBaseResponse>(
    url: string,
    body: Record<string, unknown>
  ): Promise<T> => {
    const tok = getClientSessionToken() || sessionToken;
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(tok ? { Authorization: `Bearer ${tok}` } : {})
        },
        credentials: 'include',
        body: JSON.stringify(body)
      });
      const d = (await r.json().catch(() => ({ ok: false }))) as T;
      if (!r.ok || !d.ok) {
        return {
          ok: false,
          error: d.error || (r.status === 401 ? 'You are signed out. Sign in again.' : 'Could not save. Try again.')
        } as T;
      }
      if (d.updatedOrder?.id) {
        const updatedOrder = d.updatedOrder;
        setOrders((prev) => {
          const next = prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o));
          liveRef.current.orders = next;
          return next;
        });
      }
      syncRef.current.ov = -1;
      syncRef.current.gv = -1;
      syncRef.current.sv = -1;
      return d;
    } catch {
      return { ok: false, error: 'Network error. Check the internet and try again.' } as T;
    }
  };

  const markOutOfStock: StoreContextType['markOutOfStock'] = (orderId: string, productIds: string[]) =>
    stockCall('/api/stock/out-of-stock', { orderId, productIds });

  const restockProduct: StoreContextType['restockProduct'] = (productId: string, restockQty?: number | null) =>
    stockCall('/api/stock/restock', restockQty !== undefined ? { productId, restockQty } : { productId });

  const restockOrders: StoreContextType['restockOrders'] = (orderIds: string[]) =>
    stockCall('/api/stock/restock-orders', { orderIds });

  return {
    checkPromoCode,
    placeOrder,
    cancelOrder,
    cancelOrderItem,
    cancelAllOrders,
    markOrderDone,
    addOrderServiceNote,
    updateOrderStatus,
    batchUpdateOrderStatus,
    batchMarkOrderPacking,
    markInboxRead,
    markOutOfStock,
    restockProduct,
    restockOrders
  };
}
