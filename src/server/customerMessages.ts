// The customer inbox. Messages are kept on the server against the customer ACCOUNT (not a phone or a browser), so a customer
// who cleared the site or signed in on another device still gets them, and nobody else ever does.
// Pure functions over a plain array (saved with the shop file and copied to the cloud), so they are easy to test.
import crypto from 'node:crypto';

export type MessageKind = 'accepted' | 'delivered' | 'out_of_stock' | 'restocked' | 'rate';

export interface CustomerMessage {
  id: string;
  key: string;                 // one message per event: sending the same event twice changes nothing
  customerNumber: string;
  kind: MessageKind;
  title: string;
  text: string;
  orderIds?: string[];
  productCodes?: string[];
  productIds?: string[];       // 'rate' messages: the products to rate
  createdAt: string;
  readAt?: string;
}

export const MAX_PER_CUSTOMER = 50;
export const TTL_DAYS = 7; // customer messages are deleted by themselves after 7 days
export const OUT_OF_STOCK_TEXT = "We sincerely apologize, but the product is currently out of stock. We'll notify you as soon as it becomes available. Thank you for your patience and understanding! ❤️";

const clean = (s: unknown, max = 400) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);

/** Tailored out-of-stock message naming the unavailable item(s) and confirming whether remaining items stay active. */
export const outOfStockText = (
  productNames: string[],
  options?: { partial?: boolean; remainingCount?: number }
): { title: string; text: string } => {
  const names = productNames.map((n) => clean(n, 70)).filter(Boolean);
  const label = names.length
    ? names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '')
    : 'the requested product';
  if (options?.partial) {
    const rem = Math.max(1, Number(options.remainingCount) || 1);
    return {
      title: 'Item out of stock',
      text: `We sincerely apologize, ${label} is currently out of stock and was removed from your order total. Your remaining ${rem} item${rem === 1 ? ' is' : 's are'} still active and will be processed normally. We'll notify you as soon as ${label} becomes available! ❤️`
    };
  }
  return {
    title: 'Product out of stock',
    text: names.length
      ? `We sincerely apologize, but ${label} is currently out of stock. We'll notify you as soon as it becomes available. Thank you for your patience and understanding! ❤️`
      : OUT_OF_STOCK_TEXT
  };
};

/** Adds a message once. Returns the stored message, or null when the same event was already sent. */
export function addMessage(list: CustomerMessage[], m: Omit<CustomerMessage, 'id' | 'createdAt'> & { createdAt?: string }, now = new Date()): CustomerMessage | null {
  if (!m.customerNumber || !m.key) return null;
  if (list.some((x) => x.key === m.key && x.customerNumber === m.customerNumber)) return null;
  const msg: CustomerMessage = {
    id: 'msg_' + crypto.randomBytes(6).toString('hex'),
    key: clean(m.key, 200), customerNumber: clean(m.customerNumber, 60), kind: m.kind,
    title: clean(m.title, 120), text: clean(m.text, 600),
    orderIds: m.orderIds?.map((x) => clean(x, 80)).slice(0, 20), productCodes: m.productCodes?.map((x) => clean(x, 40)).slice(0, 20), productIds: m.productIds?.map((x) => clean(x, 120)).filter(Boolean).slice(0, 5),
    createdAt: m.createdAt || now.toISOString()
  };
  list.push(msg);
  return msg;
}

/** Drops messages older than the keep time and keeps only the newest ones per customer. Returns how many were removed. */
export function pruneMessages(list: CustomerMessage[], now = new Date()): number {
  const cutoff = now.getTime() - TTL_DAYS * 86400000;
  const before = list.length;
  const fresh = list.filter((m) => new Date(m.createdAt).getTime() >= cutoff);
  const per = new Map<string, CustomerMessage[]>();
  for (const m of fresh) (per.get(m.customerNumber) || per.set(m.customerNumber, []).get(m.customerNumber)!).push(m);
  const keep = new Set<string>();
  for (const arr of per.values()) arr.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_PER_CUSTOMER).forEach((m) => keep.add(m.id));
  const out = fresh.filter((m) => keep.has(m.id));
  list.length = 0; list.push(...out);
  return before - list.length;
}

/** Only this customer's messages, newest first. */
export const messagesFor = (list: CustomerMessage[], customerNumber: string): CustomerMessage[] =>
  !customerNumber ? [] : list.filter((m) => m.customerNumber === customerNumber).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** Marks the given messages of THIS customer as read (ids of other customers are ignored). Returns how many changed. */
export function markRead(list: CustomerMessage[], customerNumber: string, ids: string[], now = new Date()): number {
  const want = new Set(ids);
  let n = 0;
  for (const m of list) if (m.customerNumber === customerNumber && want.has(m.id) && !m.readAt) { m.readAt = now.toISOString(); n++; }
  return n;
}

/** Wording for the messages the shop writes itself (accepted/delivered use the existing push wording). */
export const restockText = (shopName: string, productName: string, _code?: string): { title: string; text: string } => {
  const shop = clean(shopName, 60) || 'our shop';
  const name = clean(productName, 80) || 'Your product';
  return {
    title: 'Back in stock 🎉',
    text: `We are sorry we could not supply ${name} last time. Good news: it is back in stock now! Tap the product below and order it again. Thank you for your patience. – ${shop}`
  };
};

/** "How was your order?" wording for the inbox, sent once an order is delivered. */
export const rateText = (shopName: string, productNames: string[]): { title: string; text: string } => {
  const shop = clean(shopName, 60) || 'our shop';
  const names = productNames.map((n) => clean(n, 50)).filter(Boolean).slice(0, 3);
  const what = names.length ? names.join(', ') + (productNames.length > names.length ? ' and more' : '') : 'your order';
  return { title: 'How was your order? ⭐', text: `Thank you for shopping with ${shop}! Please rate ${what}. It takes 10 seconds and helps other customers.` };
};
