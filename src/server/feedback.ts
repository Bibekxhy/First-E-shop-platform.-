// Customer feedback (star rating + comment) on products. Kept in the shop file against the customer ACCOUNT, one review
// per customer per product (sending again edits it). Pure functions over a plain array so they are easy to test.
import crypto from 'node:crypto';

export interface Feedback {
  id: string;
  productId: string;
  customerNumber: string;   // private: never sent to other customers
  name: string;             // already shortened ("Ram S.") so a full name is never shown to others
  rating: number;           // 1..5, whole stars
  comment: string;          // may be empty (a rating alone is fine)
  verified: boolean;        // the customer has a completed (delivered) order containing this product
  hidden?: boolean;         // the owner hid it: not shown to others and not counted in the average (the writer still sees it, marked hidden)
  createdAt: string;
  updatedAt?: string;
}

export const COMMENT_MAX = 500;
export const KEEP_TOTAL = 5000;
export const PER_HOUR = 20;

const clean = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\s+\n/g, '\n').trim().slice(0, max);

/** "Ram Sharma" -> "Ram S." ; one word stays as is ; nothing -> "Customer". */
export function shortName(full: unknown): string {
  const parts = clean(full, 80).split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Customer';
  if (parts.length === 1) return parts[0].slice(0, 20);
  return `${parts[0].slice(0, 20)} ${Array.from(parts[parts.length - 1])[0].toUpperCase()}.`;
}

export type Checked = { ok: true; productId: string; rating: number; comment: string } | { ok: false; error: string };

export function checkInput(body: any): Checked {
  const productId = clean(body?.productId, 120);
  if (!productId) return { ok: false, error: 'Which product is this about?' };
  const rating = Number(body?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { ok: false, error: 'Please choose 1 to 5 stars.' };
  if (body?.comment != null && typeof body.comment !== 'string') return { ok: false, error: 'The comment must be text.' };
  const raw = String(body?.comment ?? '');
  if (raw.trim().length > COMMENT_MAX) return { ok: false, error: `Please keep the comment under ${COMMENT_MAX} letters.` };
  return { ok: true, productId, rating, comment: clean(raw, COMMENT_MAX) };
}

/** True when this customer has a delivered order that contains the product. */
export function isVerifiedBuyer(orders: any[], customerNumber: string, productId: string): boolean {
  const cust = String(customerNumber || '').trim();
  const pid = String(productId || '').trim();
  if (!cust || !pid) return false;
  return (orders || []).some(
    (o) =>
      String(o?.customerNumber || '').trim() === cust &&
      String(o?.status || '').trim().toLowerCase() === 'completed' &&
      Array.isArray(o.items) &&
      o.items.some((it: any) => !it?.outOfStock && String(it?.productId ?? '').trim() === pid)
  );
}

export interface SaveArgs { productId: string; rating: number; comment: string; customerNumber: string; customerName: string; verified: boolean }

/** Adds the review, or edits the customer's earlier review of the same product. Returns it and whether it was new. */
export function saveReview(list: Feedback[], a: SaveArgs, now = new Date()): { review: Feedback; created: boolean } {
  const iso = now.toISOString();
  const old = list.find((f) => f.customerNumber === a.customerNumber && f.productId === a.productId);
  if (old) {
    Object.assign(old, { rating: a.rating, comment: a.comment, name: shortName(a.customerName), verified: a.verified || old.verified, updatedAt: iso });
    return { review: old, created: false };
  }
  const review: Feedback = { id: 'fb_' + crypto.randomBytes(6).toString('hex'), productId: a.productId, customerNumber: a.customerNumber, name: shortName(a.customerName), rating: a.rating, comment: a.comment, verified: a.verified, createdAt: iso };
  list.push(review);
  if (list.length > KEEP_TOTAL) list.splice(0, list.length - KEEP_TOTAL); // oldest go first
  return { review, created: true };
}

/** Too many new reviews from one customer within the last hour. */
export const tooMany = (list: Feedback[], customerNumber: string, now = Date.now()) =>
  list.filter((f) => f.customerNumber === customerNumber && new Date(f.updatedAt || f.createdAt).getTime() > now - 3600000).length >= PER_HOUR;

export interface Summary { avg: number; count: number; stars: [number, number, number, number, number] }

export function summarize(list: Feedback[], productId?: string): Summary {
  const stars: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  let sum = 0, count = 0;
  for (const f of list) {
    if (f.hidden || (productId && f.productId !== productId)) continue;
    if (f.rating < 1 || f.rating > 5) continue;
    stars[f.rating - 1]++; sum += f.rating; count++;
  }
  return { avg: count ? Math.round((sum / count) * 10) / 10 : 0, count, stars };
}

/** {productId: {avg, count}} for every reviewed product, for the stars on the catalog cards. */
export function summaryByProduct(list: Feedback[]): Record<string, { avg: number; count: number }> {
  const acc: Record<string, { sum: number; count: number }> = {};
  for (const f of list) {
    if (f.hidden || f.rating < 1 || f.rating > 5) continue;
    const a = (acc[f.productId] ||= { sum: 0, count: 0 });
    a.sum += f.rating; a.count++;
  }
  const out: Record<string, { avg: number; count: number }> = {};
  for (const [id, a] of Object.entries(acc)) out[id] = { avg: Math.round((a.sum / a.count) * 10) / 10, count: a.count };
  return out;
}

/** What other customers may see: no customer number. `mine` marks the viewer's own review. Newest first. */
export function publicReviews(list: Feedback[], productId: string, viewerCustomerNumber?: string, limit = 100) {
  return list.filter((f) => f.productId === productId && (!f.hidden || (Boolean(viewerCustomerNumber) && f.customerNumber === viewerCustomerNumber)))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime())
    .slice(0, limit)
    .map((f) => ({ id: f.id, name: f.name, rating: f.rating, comment: f.comment, verified: f.verified, ...(f.hidden ? { hidden: true } : {}), createdAt: f.createdAt, updatedAt: f.updatedAt, mine: Boolean(viewerCustomerNumber) && f.customerNumber === viewerCustomerNumber }));
}

/** Removes a review. The owner may remove any; a customer only their own. Returns true when something was removed. */
export function removeReview(list: Feedback[], id: string, who: { owner: boolean; customerNumber?: string }): boolean {
  const i = list.findIndex((f) => f.id === id && (who.owner || (Boolean(who.customerNumber) && f.customerNumber === who.customerNumber)));
  if (i < 0) return false;
  list.splice(i, 1);
  return true;
}

/** Owner: hide or show a review. Returns true when it exists. */
export function setHidden(list: Feedback[], id: string, hidden: boolean): boolean {
  const f = list.find((x) => x.id === id);
  if (!f) return false;
  if (hidden) f.hidden = true; else delete f.hidden;
  return true;
}

/** Owner list: every review of every product, newest first (no customer number). */
export function ownerList(list: Feedback[], productName: (id: string) => string, limit = 300) {
  return [...list]
    .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime())
    .slice(0, limit)
    .map((f) => ({ id: f.id, productId: f.productId, product: productName(f.productId), name: f.name, rating: f.rating, comment: f.comment, verified: f.verified, hidden: Boolean(f.hidden), createdAt: f.createdAt, updatedAt: f.updatedAt }));
}

/** Backup restore: adds the reviews this shop does not have yet (by id, and never a second review by the same customer for the same product).
 *  Existing reviews are never changed or removed. Returns how many were added. */
export function mergeFeedback(list: Feedback[], incoming: unknown): number {
  if (!Array.isArray(incoming)) return 0;
  const haveId = new Set(list.map((f) => f.id));
  const haveKey = new Set(list.map((f) => `${f.customerNumber}|${f.productId}`));
  let added = 0;
  for (const x of incoming as any[]) {
    if (!x || typeof x !== 'object') continue;
    const id = clean(x.id, 40), productId = clean(x.productId, 120), customerNumber = clean(x.customerNumber, 60);
    const rating = Number(x.rating);
    if (!id || !productId || !customerNumber || !Number.isInteger(rating) || rating < 1 || rating > 5 || haveId.has(id) || haveKey.has(`${customerNumber}|${productId}`)) continue;
    const created = new Date(x.createdAt);
    list.push({
      id, productId, customerNumber, name: shortName(x.name), rating, comment: clean(x.comment, COMMENT_MAX), verified: Boolean(x.verified),
      ...(x.hidden ? { hidden: true } : {}),
      createdAt: isNaN(created.getTime()) ? new Date().toISOString() : created.toISOString(),
      ...(x.updatedAt && !isNaN(new Date(x.updatedAt).getTime()) ? { updatedAt: new Date(x.updatedAt).toISOString() } : {})
    });
    haveId.add(id); haveKey.add(`${customerNumber}|${productId}`); added++;
  }
  if (list.length > KEEP_TOTAL) list.splice(0, list.length - KEEP_TOTAL);
  return added;
}
