// The mirror: keeps a second, durable copy of customers, orders, reviews, the catalog, settings and photos.
// Customers and orders are add-only; the live catalog (groups) removes deleted groups so removed products never reappear.
// counted, logged, and retried later with growing waits.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DurableStore, DurableDoc } from './types';

export interface MirrorState {
  gv: number; sv: number; ov: number;
  groups: any[] | null; settings: any | null; orders: any[]; customers: any[];
  credentials?: any | null;
  /** customer inbox (messages waiting for customers); kept in the cloud copy as one meta document */
  messages?: any[];
  mv?: number;
  /** problems reported by customers */
  reports?: any[];
  /** money of completed orders that were deleted after 24 h */
  salesLedger?: any[];
  /** customer star ratings + comments on products */
  feedback?: any[];
  /** owner promo codes & coupon usage */
  promos?: any[];
  pv?: number;
}

const CHUNK = 700_000; // Firestore documents are limited to 1 MiB
const sha1 = (s: string) => crypto.createHash('sha1').update(s).digest('hex');
const keyOf = (o: any, i: number) => String(o?.customerNumber || o?.id || 'row' + i);

/** Turns the state into documents. A big document becomes a head + numbered parts. */
export const buildDocs = (st: MirrorState): DurableDoc[] => {
  const now = new Date().toISOString();
  const out: DurableDoc[] = [];
  const add = (collection: DurableDoc['collection'], id: string, value: any) => {
    const json = JSON.stringify(value);
    if (json.length <= CHUNK) { out.push({ collection, id, json, hash: sha1(json), updatedAt: now }); return; }
    const n = Math.ceil(json.length / CHUNK);
    out.push({ collection, id, json: JSON.stringify({ __chunks: n }), hash: sha1(json), updatedAt: now });
    for (let i = 0; i < n; i++) {
      const part = json.slice(i * CHUNK, (i + 1) * CHUNK);
      out.push({ collection, id: `${id}~part${i}`, json: part, hash: sha1(part), updatedAt: now });
    }
  };
  st.customers.forEach((c, i) => add('customers', keyOf(c, i), c));
  st.orders.forEach((o, i) => add('orders', String(o?.id || 'row' + i), o));
  (st.groups || []).forEach((g, i) => add('groups', String(g?.id || 'row' + i), { ...g, __order: i }));
  if (st.groups !== null) {
    const groupIds = (st.groups || []).map((g, i) => String(g?.id || 'row' + i));
    add('meta', 'catalog', { empty: groupIds.length === 0, groupIds, gv: st.gv });
  }
  if (st.settings) add('meta', 'settings', st.settings);
  add('meta', 'versions', { gv: st.gv, sv: st.sv, ov: st.ov });
  if (st.credentials) add('meta', 'credentials', st.credentials);
  if (Array.isArray(st.messages) && st.messages.length) add('meta', 'messages', { mv: st.mv || 0, list: st.messages });
  if (Array.isArray(st.reports) && st.reports.length) add('meta', 'reports', { list: st.reports });
  if (Array.isArray(st.salesLedger) && st.salesLedger.length) add('meta', 'salesLedger', { list: st.salesLedger });
  // reviews: written only when there are some, so a freshly wiped shop can never overwrite the cloud copy with an empty list
  if (Array.isArray(st.feedback) && st.feedback.length) add('meta', 'feedback', { list: st.feedback });
  if (Array.isArray(st.promos) && (st.promos.length > 0 || (st.pv || 0) > 0)) add('meta', 'promos', { pv: st.pv || 0, list: st.promos });
  return out;
};

/** Rebuilds the state from documents (reverse of buildDocs). */
export const assembleDocs = (docs: DurableDoc[]): MirrorState => {
  const byKey = new Map(docs.map((d) => [`${d.collection}/${d.id}`, d]));
  const read = (d: DurableDoc): any => {
    const head = JSON.parse(d.json);
    if (head && typeof head === 'object' && typeof head.__chunks === 'number' && Object.keys(head).length === 1) {
      let text = '';
      for (let i = 0; i < head.__chunks; i++) {
        const p = byKey.get(`${d.collection}/${d.id}~part${i}`);
        if (!p) throw new Error(`missing part ${i} of ${d.collection}/${d.id}`);
        text += p.json;
      }
      return JSON.parse(text);
    }
    return head;
  };
  const heads = (c: DurableDoc['collection']) => docs.filter((d) => d.collection === c && !/~part\d+$/.test(d.id));
  const groupsRaw = heads('groups').map(read).sort((a, b) => (a.__order ?? 0) - (b.__order ?? 0)).map((g: any) => { const { __order, ...rest } = g; return rest; });
  const meta = (id: string) => { const d = byKey.get('meta/' + id); return d ? read(d) : null; };
  const catMeta = meta('catalog');
  let groups: any[] | null = groupsRaw.length ? groupsRaw : null;
  if (catMeta && typeof catMeta === 'object') {
    if (catMeta.empty === true) {
      groups = [];
    } else if (Array.isArray(catMeta.groupIds)) {
      const allowed = new Set(catMeta.groupIds.map((x: any) => String(x)));
      groups = groupsRaw.filter((g: any, i: number) => allowed.has(String(g?.id || 'row' + i)));
    }
  }
  const v = meta('versions') || {};
  return {
    gv: v.gv || 0, sv: v.sv || 0, ov: v.ov || 0,
    customers: heads('customers').map(read), orders: heads('orders').map(read),
    groups, settings: meta('settings'), credentials: meta('credentials'),
    messages: Array.isArray(meta('messages')?.list) ? meta('messages').list : [], mv: meta('messages')?.mv || 0,
    reports: Array.isArray(meta('reports')?.list) ? meta('reports').list : [],
    salesLedger: Array.isArray(meta('salesLedger')?.list) ? meta('salesLedger').list : [],
    feedback: Array.isArray(meta('feedback')?.list) ? meta('feedback').list : [],
    promos: Array.isArray(meta('promos')?.list) ? meta('promos').list : [],
    pv: meta('promos')?.pv || 0
  };
};

export interface MirrorStatus {
  store: string; lastSyncAt: string | null; lastError: string | null; failures: number;
  nextTryAt: string | null; lastWrote: number; photosUploaded: number; pending: boolean;
  /** set while the cloud copy is protected from this (apparently reset) shop: nothing is written until the owner decides */
  pausedReason: string | null;
}

export const createMirror = (opts: { store: DurableStore; imgDir?: string; log?: (m: string) => void }) => {
  const { store } = opts;
  const log = opts.log || (() => {});
  const synced = new Map<string, string>(); // collection/id -> hash already in the cloud
  let running = false, again = false, catalogPruned = false;
  let lastSyncAt: string | null = null, lastError: string | null = null, failures = 0, nextTry = 0, lastWrote = 0, photosUploaded = 0;
  // Reset protection: a shop that starts empty / on the default catalog (the host wiped the disk) must NEVER overwrite a richer cloud copy.
  let guardDone = false, paused: string | null = null, lastEval = 0;

  const evaluate = async (st: MirrorState): Promise<string | null> => {
    // cheap on purpose: two counts and one small document, never a download of every record
    const [cc, oc, verDoc] = await Promise.all([store.countDocs('customers'), store.countDocs('orders'), store.getDoc('meta', 'versions')]);
    if (cc === 0 && oc === 0 && !verDoc) return null; // brand-new cloud
    const ver = verDoc ? JSON.parse(verDoc.json) : {};
    const why: string[] = [];
    if (st.customers.length === 0 && st.orders.length === 0 && (cc > 0 || oc > 0)) why.push(`this shop is empty but the cloud copy has ${cc} customers and ${oc} orders`);
    if ((ver.gv || 0) > st.gv) why.push('the product catalog here is older than the cloud copy');
    if ((ver.sv || 0) > st.sv) why.push('the shop settings here are older than the cloud copy');
    return why.length ? why.join('; ') : null;
  };

  const syncPhotos = async () => {
    if (!opts.imgDir || !fs.existsSync(opts.imgDir)) return;
    try {
      const files = await store.listFiles();
      const have = new Set(files);
      for (const name of fs.readdirSync(opts.imgDir)) {
        if (!/^[a-f0-9]{40}\.(jpg|png|webp|gif)$/.test(name) || have.has(name)) continue;
        await store.putFile(name, fs.readFileSync(path.join(opts.imgDir, name)));
        photosUploaded++;
      }
    } catch (e: any) {
      log(`[durable] photo storage skipped: ${e?.message || e}`);
    }
  };

  /** One pass: writes only what changed. Safe to call as often as wanted (single-flight). */
  let inFlight: Promise<unknown> | null = null;
  /** One pass at a time. A "write it right now" request that arrives while a pass is running WAITS for that pass and then runs its own,
   *  so it never reports success for data it did not write (the pass that was running started before the new data existed). */
  const sync = async (st: MirrorState, force = false): Promise<{ ok: boolean; wrote: number; error?: string }> => {
    for (let waited = 0; running && force && inFlight && waited < 4; waited++) { again = true; try { await inFlight; } catch { /* that pass reports its own failure */ } }
    const p = syncOnce(st, force);
    inFlight = p;
    try { return await p; } finally { if (inFlight === p) inFlight = null; }
  };
  const syncOnce = async (st: MirrorState, force = false): Promise<{ ok: boolean; wrote: number; error?: string }> => {
    if (running) { again = true; return { ok: !force, wrote: 0, ...(force ? { error: 'another save to the cloud is still running' } : {}) }; }
    if (!force && Date.now() < nextTry) return { ok: false, wrote: 0, error: 'waiting before the next try' };
    running = true;
    try {
      if (!guardDone || paused) {
        if (!guardDone || Date.now() - lastEval > 60_000) {
          paused = await evaluate(st); guardDone = true; lastEval = Date.now();
        }
        if (paused) return { ok: false, wrote: 0, error: 'paused to protect the cloud copy: ' + paused };
      }
      const docs = buildDocs(st);
      const changed = docs.filter((d) => synced.get(`${d.collection}/${d.id}`) !== d.hash);
      if (changed.length) await store.putDocs(changed);
      for (const d of changed) synced.set(`${d.collection}/${d.id}`, d.hash);
      // Prune deleted catalog groups in the cloud so removed products never resurrect
      if (Array.isArray(st.groups) && store.deleteDocs && (!catalogPruned || changed.some((d) => d.collection === 'groups' || (d.collection === 'meta' && d.id === 'catalog')))) {
        try {
          const remoteGroups = await store.getDocs('groups');
          const keepIds = new Set(docs.filter((d) => d.collection === 'groups').map((d) => d.id));
          const staleIds = remoteGroups.map((d) => d.id).filter((id) => !keepIds.has(id));
          if (staleIds.length) {
            await store.deleteDocs('groups', staleIds);
            for (const id of staleIds) synced.delete(`groups/${id}`);
          }
          catalogPruned = true;
        } catch (e: any) {
          log(`[durable] catalog prune skipped: ${e?.message || e}`);
        }
      }
      await syncPhotos();
      lastWrote = changed.length; lastSyncAt = new Date().toISOString(); lastError = null; failures = 0; nextTry = 0;
      return { ok: true, wrote: changed.length };
    } catch (e: any) {
      failures++;
      lastError = String(e?.message || e).slice(0, 200);
      nextTry = Date.now() + Math.min(30_000 * 2 ** (failures - 1), 30 * 60_000); // 30s, 1m, 2m ... max 30m
      log(`[durable] sync failed (${failures}): ${lastError}`);
      return { ok: false, wrote: 0, error: lastError };
    } finally { running = false; }
  };

  const pull = async (): Promise<MirrorState & { empty: boolean }> => {
    const all: DurableDoc[] = [];
    for (const c of ['customers', 'orders', 'groups', 'meta'] as const) all.push(...(await store.getDocs(c)));
    const st = assembleDocs(all);
    return { ...st, empty: all.length === 0 };
  };

  /** Compares local data with the cloud copy: counts, and records that differ. Changes nothing. */
  const verify = async (st: MirrorState) => {
    const cloud = await pull();
    const ids = (a: any[], f: (x: any, i: number) => string) => new Set(a.map(f));
    const missing = (local: any[], remote: any[], f: (x: any, i: number) => string) => { const r = ids(remote, f); return local.filter((x, i) => !r.has(f(x, i))).length; };
    const res = {
      cloudEmpty: cloud.empty,
      customers: { local: st.customers.length, cloud: cloud.customers.length, missingInCloud: missing(st.customers, cloud.customers, keyOf) },
      orders: { local: st.orders.length, cloud: cloud.orders.length, missingInCloud: missing(st.orders, cloud.orders, (o, i) => String(o?.id || 'row' + i)) },
      groups: { local: (st.groups || []).length, cloud: (cloud.groups || []).length }
    };
    return { ...res, inSync: !res.cloudEmpty && res.customers.missingInCloud === 0 && res.orders.missingInCloud === 0 };
  };

  return {
    sync, pull, verify,
    /** the owner approved overwriting the cloud copy with what is here */
    release: () => { guardDone = true; paused = null; },
    /** after a restore: check again on the next sync */
    recheck: () => { guardDone = false; paused = null; },
    needsAnother: () => { const a = again; again = false; return a; },
    forgetHashes: () => synced.clear(),
    status: (): MirrorStatus => ({
      store: store.name, lastSyncAt, lastError, failures, lastWrote, photosUploaded, pending: running, pausedReason: paused,
      nextTryAt: nextTry > Date.now() ? new Date(nextTry).toISOString() : null
    })
  };
};
