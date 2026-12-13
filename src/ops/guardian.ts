// Database Guardian + Order Integrity: checks records before / after they are saved and provides strictly SAFE,
// non-destructive self-healing for mismatched totals, duplicated line items, missing backfillable fields, and ID collisions.
export interface Issue { kind: string; severity: 'info' | 'warn' | 'error'; id: string; detail: string }

export interface IntegrityHealResult {
  customersModified: number;
  ordersModified: number;
  healedOrderIds: string[];
  healedCustomerNumbers: string[];
  actions: string[];
}

const isStr = (v: any) => typeof v === 'string' && v.trim().length > 0;
const VALID_STATUS = ['pending', 'accepted', 'out_for_delivery', 'completed', 'cancelled', 'rejected', 'returned']; // every status the shop uses

export const validateCustomer = (c: any): string[] => {
  const p: string[] = [];
  if (!c || typeof c !== 'object') return ['not an object'];
  if (!isStr(c.customerNumber)) p.push('missing customerNumber');
  if (!isStr(c.name)) p.push('missing name');
  if (String(c.phone ?? '').replace(/\D/g, '').length < 10) p.push('phone is not a 10-digit number');
  return p;
};

export const validateOrder = (o: any): string[] => {
  const p: string[] = [];
  if (!o || typeof o !== 'object') return ['not an object'];
  if (!isStr(o.id)) p.push('missing id');
  if (!isStr(o.customerNumber)) p.push('missing customerNumber');
  if (!Array.isArray(o.items) || o.items.length === 0) p.push('has no items');
  else {
    for (const [i, it] of o.items.entries()) {
      if (!(Number(it?.quantity) >= 1)) p.push(`item ${i + 1}: bad quantity`);
      if (!(Number(it?.price) >= 0) || !Number.isFinite(Number(it?.price))) p.push(`item ${i + 1}: bad price`);
    }
    const sum = o.items.reduce((s: number, it: any) => (it?.outOfStock ? s : s + Number(it?.price || 0) * Number(it?.quantity || 0)), 0);
    const promoDiscount = Math.min(sum, Math.max(0, Number(o.promoDiscount) || 0));
    const expectedTotal = Math.max(0, sum - promoDiscount);
    if (Number.isFinite(Number(o.totalPrice)) && Math.abs(expectedTotal - Number(o.totalPrice)) > Math.max(1, sum * 0.01)) { // totalPrice is the PRODUCTS total after promoDiscount; the delivery charge is a separate field
      p.push(`total ${o.totalPrice} does not match items ${expectedTotal}`);
    }
  }
  if (o.status !== undefined && !VALID_STATUS.includes(o.status)) p.push(`unknown status "${o.status}"`);
  return p;
};

const itemSig = (it: any): string =>
  `${String(it?.productId || '')}|${Number(it?.price || 0)}|${Number(it?.quantity || 1)}|${String(it?.selectedSize || '')}|${String(it?.comboPartId || '')}|${Boolean(it?.outOfStock)}`;

const sumActiveItems = (items: any[]): number =>
  items.reduce((s: number, it: any) => (it?.outOfStock ? s : s + Number(it?.price || 0) * Number(it?.quantity || 0)), 0);

/**
 * Repairs orders where repeated cloud backfill/upsert passes duplicated the same line item(s)
 * (e.g., 4 identical copies of a 1x item while totalPrice/subtotalPrice equals 1x of the item).
 * Returns the list of order IDs that were healed in place.
 */
export const healCorruptedOrderItems = (orders: any[]): string[] => {
  if (!Array.isArray(orders)) return [];
  const healedIds: string[] = [];
  for (const o of orders) {
    if (!o || typeof o !== 'object' || !Array.isArray(o.items) || o.items.length <= 1) continue;
    const totalPrice = Number(o.totalPrice);
    if (!Number.isFinite(totalPrice) || totalPrice < 0) continue;
    const rawSum = sumActiveItems(o.items);
    const rawPromo = Math.min(rawSum, Math.max(0, Number(o.promoDiscount) || 0));
    if (Math.abs(Math.max(0, rawSum - rawPromo) - totalPrice) <= Math.max(1, rawSum * 0.01)) continue;

    const matchesExpected = (candidate: any[]): boolean => {
      if (!candidate.length || candidate.length >= o.items.length) return false;
      const cSum = sumActiveItems(candidate);
      const cPromo = Math.min(cSum, Math.max(0, Number(o.promoDiscount) || 0));
      const cTotal = Math.max(0, cSum - cPromo);
      return Math.abs(cTotal - totalPrice) <= Math.max(1, cSum * 0.01);
    };

    let repaired: any[] | null = null;

    // 1. Check if items is k repeated copies of a base sequence of length m
    const n = o.items.length;
    for (let m = 1; m <= Math.floor(n / 2); m++) {
      if (n % m !== 0) continue;
      const base = o.items.slice(0, m);
      let allMatch = true;
      for (let i = m; i < n; i++) {
        if (itemSig(o.items[i]) !== itemSig(base[i % m])) {
          allMatch = false;
          break;
        }
      }
      if (allMatch && matchesExpected(base)) {
        repaired = base;
        break;
      }
    }

    // 2. Fallback: deduplicate identical item signatures if every item is a duplicate and unique set matches totalPrice
    if (!repaired) {
      const seen = new Set<string>();
      const unique: any[] = [];
      for (const it of o.items) {
        const sig = itemSig(it);
        if (!seen.has(sig)) {
          seen.add(sig);
          unique.push(it);
        }
      }
      if (matchesExpected(unique)) {
        repaired = unique;
      }
    }

    if (repaired) {
      o.items = repaired;
      healedIds.push(String(o.id || '?'));
    }
  }
  return healedIds;
};

export const scanData = (state: { customers: any[]; orders: any[]; groups: any[] | null }) => {
  const issues: Issue[] = [];
  const phone = (v: any) => String(v ?? '').replace(/\D/g, '').slice(-10);
  const seenPhone = new Map<string, string>();
  const seenNum = new Map<string, number>();
  for (const c of state.customers) {
    for (const p of validateCustomer(c)) issues.push({ kind: 'customer.invalid', severity: 'warn', id: String(c?.customerNumber ?? '?'), detail: p });
    const ph = phone(c?.phone);
    if (ph.length === 10) {
      if (seenPhone.has(ph)) issues.push({ kind: 'customer.duplicate-phone', severity: 'warn', id: String(c.customerNumber), detail: `same phone as ${seenPhone.get(ph)}` });
      else seenPhone.set(ph, String(c.customerNumber));
    }
    seenNum.set(String(c?.customerNumber), (seenNum.get(String(c?.customerNumber)) || 0) + 1);
  }
  for (const [n, k] of seenNum) if (k > 1) issues.push({ kind: 'customer.duplicate-number', severity: 'error', id: n, detail: `customer number used ${k} times` });

  const custNums = new Set(state.customers.map((c) => String(c?.customerNumber)));
  const productIds = new Set<string>();
  for (const g of state.groups || []) for (const it of g?.items || []) productIds.add(String(it?.id));
  const seenOrder = new Map<string, number>();
  for (const o of state.orders) {
    for (const p of validateOrder(o)) issues.push({ kind: 'order.invalid', severity: 'warn', id: String(o?.id ?? '?'), detail: p });
    seenOrder.set(String(o?.id), (seenOrder.get(String(o?.id)) || 0) + 1);
    if (o?.customerNumber && !custNums.has(String(o.customerNumber))) issues.push({ kind: 'order.unknown-customer', severity: 'info', id: String(o.id), detail: `customer ${o.customerNumber} is not in the customer list` });
    if (productIds.size) for (const it of o?.items || []) if (it?.productId && !productIds.has(String(it.productId))) { issues.push({ kind: 'order.unknown-product', severity: 'info', id: String(o.id), detail: `product ${it.productId} is no longer in the catalog` }); break; }
  }
  for (const [id, k] of seenOrder) if (k > 1) issues.push({ kind: 'order.duplicate-id', severity: 'error', id, detail: `order id used ${k} times` });
  return { scannedAt: new Date().toISOString(), customers: state.customers.length, orders: state.orders.length, issues, counts: { error: issues.filter((i) => i.severity === 'error').length, warn: issues.filter((i) => i.severity === 'warn').length, info: issues.filter((i) => i.severity === 'info').length } };
};

const normDigits10 = (v: any): string => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
};

const normalizeOrderStatus = (raw: any): string => {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (VALID_STATUS.includes(s)) return s;
  if (s === 'dispatched' || s === 'shipping' || s === 'on_the_way') return 'out_for_delivery';
  if (s === 'delivered' || s === 'done') return 'completed';
  if (s === 'canceled') return 'cancelled';
  return 'pending';
};

const nextUniqueCustomerNumber = (used: Set<string>): string => {
  for (let i = 0; i < 200; i++) {
    const candidate = `NP-${Math.floor(100000 + Math.random() * 900000)}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  let n = used.size + 900001;
  while (used.has(`NP-${n}`)) n++;
  const fallback = `NP-${n}`;
  used.add(fallback);
  return fallback;
};

/**
 * Strictly SAFE, non-destructive integrity self-healing for saved customers and orders:
 * - Resolves duplicate customer numbers / order IDs without deleting unique records
 * - Heals duplicated order line items from legacy backfill loops
 * - Normalizes invalid quantities, status strings, and missing/non-finite prices
 * - Recomputes drifted/zeroed/missing order totalPrice & subtotalPrice from active items and promoDiscount
 * - Backfills missing customer/order contact or address fields between linked records
 */
export const healDataIntegrity = (state: { customers: any[]; orders: any[]; groups: any[] | null }): IntegrityHealResult => {
  const actions: string[] = [];
  const healedOrders = new Set<string>();
  const healedCustomers = new Set<string>();
  const nowIso = new Date().toISOString();

  if (!Array.isArray(state.customers)) state.customers = [];
  if (!Array.isArray(state.orders)) state.orders = [];

  // 1. Build catalog lookup for recovering missing item prices if ever corrupted
  const catalogProducts = new Map<string, any>();
  for (const g of state.groups || []) {
    for (const it of g?.items || []) {
      if (it?.id) catalogProducts.set(String(it.id), it);
    }
  }

  // 2. Ensure every customer has a unique customerNumber; merge identical duplicates cleanly, re-number distinct collisions
  const usedCustNums = new Set<string>(
    state.customers.map((c) => (isStr(c?.customerNumber) ? String(c.customerNumber).trim() : '')).filter(Boolean)
  );
  const seenCustMap = new Map<string, any>();
  const dedupedCustomers: any[] = [];
  let customersMergedOrRenumbered = false;
  for (const c of state.customers) {
    if (!c || typeof c !== 'object') continue;
    let num = isStr(c.customerNumber) ? String(c.customerNumber).trim() : '';
    if (!num) {
      num = nextUniqueCustomerNumber(usedCustNums);
      c.customerNumber = num;
      c.updatedAt = nowIso;
      healedCustomers.add(num);
      actions.push(`Assigned missing customer number ${num}`);
    } else {
      c.customerNumber = num;
    }

    const existing = seenCustMap.get(num);
    if (existing) {
      const p1 = normDigits10(existing.phone);
      const p2 = normDigits10(c.phone);
      const e1 = String(existing.email || '').trim().toLowerCase();
      const e2 = String(c.email || '').trim().toLowerCase();
      const samePerson = (p1 && p2 && p1 === p2) || (e1 && e2 && e1 === e2);
      if (samePerson) {
        for (const k of ['name', 'phone', 'email', 'district', 'municipality', 'wardNo', 'place', 'passHash', 'loginPinHash', 'username']) {
          if (!isStr(existing[k]) && isStr(c[k])) existing[k] = c[k];
        }
        if (c.emailVerified && !existing.emailVerified) existing.emailVerified = true;
        existing.updatedAt = nowIso;
        customersMergedOrRenumbered = true;
        healedCustomers.add(num);
        actions.push(`Merged identical duplicate customer record ${num}`);
        continue;
      } else {
        const freshNum = nextUniqueCustomerNumber(usedCustNums);
        c.customerNumber = freshNum;
        c.updatedAt = nowIso;
        customersMergedOrRenumbered = true;
        healedCustomers.add(freshNum);
        actions.push(`Re-issued colliding customer number ${num} -> ${freshNum}`);
      }
    }
    seenCustMap.set(c.customerNumber, c);
    dedupedCustomers.push(c);
  }
  if (customersMergedOrRenumbered) {
    state.customers.splice(0, state.customers.length, ...dedupedCustomers);
  }

  // 3. Deduplicate/repair order IDs & orderNumbers cleanly without losing distinct orders
  let maxOrderNum = state.orders.reduce((m, o) => Math.max(m, Number(o?.orderNumber) || 0), 0);
  const seenOrderMap = new Map<string, any>();
  const dedupedOrders: any[] = [];
  let ordersMergedOrRenumbered = false;
  let seq = 0;

  for (const o of state.orders) {
    if (!o || typeof o !== 'object') continue;
    let oid = isStr(o.id) ? String(o.id).trim() : '';
    if (!oid) {
      oid = `ord-${Date.now()}-${++seq}`;
      o.id = oid;
      o.updatedAt = nowIso;
      healedOrders.add(oid);
      actions.push(`Assigned missing order ID ${oid}`);
    } else {
      o.id = oid;
    }

    const existing = seenOrderMap.get(oid);
    if (existing) {
      const sameCustomer = String(existing.customerNumber || '') === String(o.customerNumber || '');
      const sigA = Array.isArray(existing.items) ? existing.items.map(itemSig).join(';') : '';
      const sigB = Array.isArray(o.items) ? o.items.map(itemSig).join(';') : '';
      if (sameCustomer && sigA === sigB) {
        const tsA = Date.parse(String(existing.updatedAt || existing.createdAt || 0)) || 0;
        const tsB = Date.parse(String(o.updatedAt || o.createdAt || 0)) || 0;
        const newer = tsB >= tsA ? o : existing;
        const older = tsB >= tsA ? existing : o;
        for (const k of ['customerName', 'phone', 'district', 'municipality', 'wardNo', 'place', 'orderToken', 'assignedRider', 'assignedDriverId', 'driverId', 'payment', 'tracking', 'proof']) {
          if ((existing[k] == null || existing[k] === '') && older[k] != null && older[k] !== '') existing[k] = older[k];
          else if (newer[k] != null && newer[k] !== '') existing[k] = newer[k];
        }
        existing.updatedAt = nowIso;
        ordersMergedOrRenumbered = true;
        healedOrders.add(oid);
        actions.push(`Merged duplicate order entry ${oid}`);
        continue;
      } else {
        const freshId = `ord-${Date.now()}-${++seq}`;
        o.id = freshId;
        o.orderNumber = ++maxOrderNum;
        o.updatedAt = nowIso;
        ordersMergedOrRenumbered = true;
        healedOrders.add(freshId);
        actions.push(`Re-assigned colliding order ID ${oid} -> ${freshId}`);
      }
    }
    seenOrderMap.set(o.id, o);
    dedupedOrders.push(o);
  }
  if (ordersMergedOrRenumbered) {
    state.orders.splice(0, state.orders.length, ...dedupedOrders);
  }

  // Build customer lookups
  const custByNum = new Map<string, any>();
  const custByPhone = new Map<string, any>();
  const ambiguousPhones = new Set<string>();
  for (const c of state.customers) {
    if (isStr(c?.customerNumber)) custByNum.set(String(c.customerNumber).trim(), c);
    const p10 = normDigits10(c?.phone);
    if (p10) {
      if (custByPhone.has(p10)) ambiguousPhones.add(p10);
      else custByPhone.set(p10, c);
    }
  }

  // 4. First heal duplicated line items (e.g. legacy backfill loops)
  const dupItemOrderIds = healCorruptedOrderItems(state.orders);
  for (const oid of dupItemOrderIds) {
    healedOrders.add(oid);
    actions.push(`Removed duplicated line items on order ${oid}`);
  }

  // 5. Heal order fields, statuses, item quantities/prices, and mismatched totals
  for (const o of state.orders) {
    if (!o || typeof o !== 'object') continue;
    const oid = String(o.id);
    let touched = false;

    if (!Number.isFinite(Number(o.orderNumber)) || Number(o.orderNumber) < 1) {
      o.orderNumber = ++maxOrderNum;
      touched = true;
      actions.push(`Assigned orderNumber #${o.orderNumber} to order ${oid}`);
    }

    if (!isStr(o.customerNumber)) {
      const p10 = normDigits10(o.phone);
      const matched = p10 && !ambiguousPhones.has(p10) ? custByPhone.get(p10) : null;
      if (matched?.customerNumber) {
        o.customerNumber = matched.customerNumber;
        touched = true;
        actions.push(`Linked order ${oid} to customer ${matched.customerNumber} via phone`);
      }
    }

    const cust = isStr(o.customerNumber) ? custByNum.get(String(o.customerNumber).trim()) : null;
    if (cust) {
      if (!isStr(o.customerName) && isStr(cust.name)) { o.customerName = cust.name; touched = true; }
      if (normDigits10(o.phone).length < 10 && normDigits10(cust.phone).length === 10) { o.phone = cust.phone; touched = true; }
      if (!isStr(o.district) && isStr(cust.district)) { o.district = cust.district; touched = true; }
      if (!isStr(o.municipality) && isStr(cust.municipality)) { o.municipality = cust.municipality; touched = true; }
      if (!isStr(o.wardNo) && isStr(cust.wardNo)) { o.wardNo = cust.wardNo; touched = true; }
    }

    if (o.status !== undefined && !VALID_STATUS.includes(o.status)) {
      const fixedStatus = normalizeOrderStatus(o.status);
      actions.push(`Normalized invalid status "${o.status}" -> "${fixedStatus}" on order ${oid}`);
      o.status = fixedStatus;
      touched = true;
    } else if (o.status === undefined) {
      o.status = 'pending';
      touched = true;
    }

    if (!Number.isFinite(Number(o.deliveryCharge)) || Number(o.deliveryCharge) < 0) {
      o.deliveryCharge = 0;
      touched = true;
    }
    if (!isStr(o.createdAt)) { o.createdAt = nowIso; touched = true; }

    if (Array.isArray(o.items) && o.items.length > 0) {
      for (const it of o.items) {
        if (!it || typeof it !== 'object') continue;
        const q = Number(it.quantity);
        if (!Number.isFinite(q) || q < 1) {
          it.quantity = 1;
          touched = true;
          actions.push(`Fixed invalid item quantity on order ${oid}`);
        }
        const pr = Number(it.price);
        if (!Number.isFinite(pr) || pr < 0) {
          const catProd = it.productId ? catalogProducts.get(String(it.productId)) : null;
          const recovered = catProd && Number.isFinite(Number(catProd.price)) && Number(catProd.price) >= 0 ? Number(catProd.price) : 0;
          it.price = recovered;
          touched = true;
          actions.push(`Recovered missing item price (${recovered}) on order ${oid}`);
        }
      }

      const activeSum = Math.round(sumActiveItems(o.items));
      const rawPromo = Math.max(0, Math.round(Number(o.promoDiscount) || 0));
      const clampedPromo = Math.min(activeSum, rawPromo);
      if (o.promoDiscount !== undefined && clampedPromo !== Number(o.promoDiscount)) {
        o.promoDiscount = clampedPromo;
        touched = true;
      }
      const expectedTotal = Math.max(0, activeSum - clampedPromo);
      const curTotal = Number(o.totalPrice);
      const totalMissing = !Number.isFinite(curTotal) || curTotal < 0;
      const totalDrifted = Number.isFinite(curTotal) && Math.abs(expectedTotal - curTotal) > Math.max(1, activeSum * 0.01);

      if (totalMissing || totalDrifted) {
        actions.push(`Recalculated order ${oid} totalPrice (${o.totalPrice ?? 'missing'} -> ${expectedTotal})`);
        o.totalPrice = expectedTotal;
        if (o.subtotalPrice !== undefined || clampedPromo > 0) o.subtotalPrice = activeSum;
        touched = true;
      } else if (o.subtotalPrice !== undefined && Math.abs(activeSum - Number(o.subtotalPrice)) > Math.max(1, activeSum * 0.01)) {
        o.subtotalPrice = activeSum;
        touched = true;
      }
    }

    if (touched) {
      o.updatedAt = nowIso;
      healedOrders.add(oid);
    }
  }

  // 6. Heal customer profile missing/unnormalized fields from linked orders (newest order wins)
  const ordersByCust = new Map<string, any[]>();
  for (const o of state.orders) {
    const num = String(o?.customerNumber || '').trim();
    if (!num) continue;
    const arr = ordersByCust.get(num) || [];
    arr.push(o);
    ordersByCust.set(num, arr);
  }
  for (const arr of ordersByCust.values()) {
    arr.sort((a, b) => Date.parse(String(b?.createdAt || 0)) - Date.parse(String(a?.createdAt || 0)));
  }

  for (const c of state.customers) {
    if (!c || typeof c !== 'object') continue;
    const num = String(c.customerNumber || '').trim();
    const custOrders = ordersByCust.get(num) || [];
    let touched = false;

    if (!isStr(c.name)) {
      const fromOrder = custOrders.find((o) => isStr(o?.customerName))?.customerName;
      c.name = fromOrder ? String(fromOrder).trim() : 'Customer';
      touched = true;
      actions.push(`Recovered missing customer name for ${num}`);
    }

    const curDigits = String(c.phone ?? '').replace(/\D/g, '');
    if (curDigits.length < 10) {
      const orderPhone = custOrders.find((o) => normDigits10(o?.phone).length === 10)?.phone;
      if (orderPhone) {
        c.phone = normDigits10(orderPhone);
        touched = true;
        actions.push(`Backfilled 10-digit phone for customer ${num} from order history`);
      }
    } else if (curDigits.length > 10 && String(c.phone ?? '').trim() !== normDigits10(c.phone)) {
      const n10 = normDigits10(c.phone);
      if (n10.length === 10 && curDigits.startsWith('977')) {
        c.phone = n10;
        touched = true;
        actions.push(`Normalized +977 phone format for customer ${num}`);
      }
    }

    for (const field of ['district', 'municipality', 'wardNo'] as const) {
      if (!isStr(c[field])) {
        const val = custOrders.find((o) => isStr(o?.[field]))?.[field];
        if (val) {
          c[field] = String(val).trim();
          touched = true;
        }
      }
    }

    if (touched) {
      c.updatedAt = nowIso;
      healedCustomers.add(num);
    }
  }

  return {
    customersModified: healedCustomers.size,
    ordersModified: healedOrders.size,
    healedOrderIds: [...healedOrders],
    healedCustomerNumbers: [...healedCustomers],
    actions: actions.slice(0, 40)
  };
};

/**
 * Pure, read-only check that counts how many current scanData errors/warnings
 * can be deterministically repaired by healDataIntegrity() without owner guesswork.
 */
export const inspectHealability = (state: { customers: any[]; orders: any[]; groups: any[] | null }) => {
  const scan = scanData(state);
  const custByNum = new Map<string, any>();
  const ordersByCust = new Map<string, any[]>();
  const custByPhone = new Map<string, any>();
  const ambiguousPhones = new Set<string>();

  for (const c of state.customers || []) {
    if (isStr(c?.customerNumber)) custByNum.set(String(c.customerNumber).trim(), c);
    const p10 = normDigits10(c?.phone);
    if (p10) {
      if (custByPhone.has(p10)) ambiguousPhones.add(p10);
      else custByPhone.set(p10, c);
    }
  }
  for (const o of state.orders || []) {
    const num = String(o?.customerNumber || '').trim();
    if (!num) continue;
    const arr = ordersByCust.get(num) || [];
    arr.push(o);
    ordersByCust.set(num, arr);
  }
  const orderById = new Map<string, any>();
  for (const o of state.orders || []) if (isStr(o?.id)) orderById.set(String(o.id).trim(), o);

  let fixableIssues = 0;
  let manualOnlyIssues = 0;

  for (const iss of scan.issues) {
    if (iss.severity === 'info') continue;
    if (iss.kind === 'customer.duplicate-number' || iss.kind === 'order.duplicate-id') {
      fixableIssues++;
    } else if (iss.kind === 'customer.invalid') {
      const c = custByNum.get(iss.id);
      if (iss.detail.includes('missing customerNumber') || iss.detail.includes('missing name')) {
        fixableIssues++;
      } else if (iss.detail.includes('phone') && c) {
        const hasOrderPhone = (ordersByCust.get(iss.id) || []).some((o) => normDigits10(o?.phone).length === 10);
        if (hasOrderPhone) fixableIssues++;
        else manualOnlyIssues++;
      } else {
        manualOnlyIssues++;
      }
    } else if (iss.kind === 'order.invalid') {
      const o = orderById.get(iss.id);
      if (iss.detail.includes('has no items')) {
        manualOnlyIssues++;
      } else if (iss.detail.includes('missing customerNumber')) {
        const p10 = o ? normDigits10(o.phone) : '';
        if (p10 && !ambiguousPhones.has(p10) && custByPhone.has(p10)) fixableIssues++;
        else manualOnlyIssues++;
      } else {
        fixableIssues++;
      }
    } else {
      manualOnlyIssues++;
    }
  }

  return { scan, fixableIssues, manualOnlyIssues };
};

/** Storage growth: compares today's size with the size about a day ago. */
export const growthAlert = (history: Array<{ t: number; bytes: number }>, nowBytes: number) => {
  const dayAgo = Date.now() - 24 * 3600 * 1000;
  const past = history.filter((h) => h.t <= dayAgo + 3600 * 1000).pop() || history[0];
  if (!past || Date.now() - past.t < 6 * 3600 * 1000) return null;
  const grew = nowBytes - past.bytes;
  if (grew > 25 * 1048576 && nowBytes > past.bytes * 1.5) return `Data grew by ${(grew / 1048576).toFixed(0)} MB in about a day (from ${(past.bytes / 1048576).toFixed(0)} MB to ${(nowBytes / 1048576).toFixed(0)} MB).`;
  return null;
};
