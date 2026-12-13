// Saved replies for the shop assistant.
//
// A general question ("is COD available?") is answered by the AI once; the reply is saved here and given to the next customer who asks the
// same thing, so no AI call (no quota, no tokens) is spent on it. New kinds of questions still go to the AI, and when the shop is
// updated (settings, prices, stock, catalog) the saved replies that depended on it are stale and the AI is asked again.
//
// What is saved is deliberately narrow, because a wrong saved answer is worse than a spent token:
//  - only the FIRST message of a chat (a follow-up like "and the red one?" depends on what was said before)
//  - nothing with digits, e-mail/links, or personal / order words ("my order", "track", "cancel", ...): those need that customer's own data
//  - never a reply that prepared an order
//  - only the normalised words of the question are kept (never the customer's own sentence)

import crypto from 'node:crypto';
import { readJsonDurable, writeJsonDurable } from '../../storage/durableStore.ts';
import { saveChatReplyCacheInSupabase } from '../../db/supabaseRepo.ts';
import type { ProductCard } from '../types.ts';
import { getStoreInfo, onlinePaymentSummary } from './tools.ts';
import type { ShopData } from './tools.ts';

/** Bump when the assistant's instructions or tools change meaning, so replies saved by the old version are not reused. */
export const CACHE_VERSION = 'v1';

export const MAX_ENTRIES = 1000;
export const TTL_DAYS = 30;
const MAX_CHARS = 140;
const MAX_TOKENS = 8;

type Kind = 'faq' | 'catalog';

interface Entry {
  key: string;            // normalised words, sorted
  kind: Kind;             // faq: depends on the shop settings; catalog: also on the products
  fp: string;             // fingerprint of what the answer depended on when it was saved
  reply: string;
  cards: ProductCard[];
  hits: number;
  createdAt: string;
  lastHitAt: string;
}

// ── turning a question into a key ────────────────────────────────────────────

const PHRASES: [RegExp, string][] = [
  [/\bc\.?\s?o\.?\s?d\b/g, 'cod'],
  [/\bcash\s*(on|at|upon)\s*delivery\b/g, 'cod'],
  [/\bhome\s*delivery\b/g, 'delivery'],
  [/\bdelivery\s*(charge|charges|fee|fees|cost|price)\b/g, 'deliverycharge'],
  [/\bshipping\s*(charge|charges|fee|fees|cost|price)\b/g, 'deliverycharge'],
  [/\bonline\s*(payment|pay)\b/g, 'onlinepay'],
  [/\b(e-?sewa|khalti|ime\s*pay|connect\s*ips|mobile\s*banking)\b/g, 'onlinepay'],
  [/\bopening\s*hours?\b/g, 'hours'], [/\bopen\s*time\b/g, 'hours'], [/\bwhat\s*time\b/g, 'hours'],
  [/\bphone\s*number\b/g, 'phone'], [/\bcontact\s*(number|no)\b/g, 'phone'], [/\bmobile\s*number\b/g, 'phone']
];

// words that carry no meaning for matching (greetings, politeness, question glue, "is there" in Roman Nepali)
const STOP = new Set((
  'a an the is are am was were be do does did you your yours u ur i me we us it its this that these those there here and or of to in on at for with from by as if so ' +
  'hi hello hey hii helo namaste namaskar please pls plz sir mam madam bro dai didi bhai sathi ji ok okay thanks thank thankyou can could would will shall may ' +
  'have has had any some tell ask want know get give let kindly just also too still available availability accept accepted take use allow allowed possible support ' +
  'cha chha chhan xa xan hola ho hunchha huncha ke k kya ki ka ko ma lai ni'
).split(/\s+/).filter(Boolean));

// a question about the customer's own things cannot be answered from a saved reply ("how to order" is general; "my order" / "track" / "cancel" are not)
const PERSONAL_ONLY = new Set('my mine mero meri maile track tracking status cancel cancelled cancelling refund account password otp pin received token'.split(' '));

/** The first word list of a message after cleaning, or null when this message must never be saved. */
export function questionKey(raw: string): { key: string; tokens: string[] } | null {
  let t = String(raw || '').toLowerCase().trim();
  if (!t || t.length > MAX_CHARS) return null;
  if (/[0-9०-९@]|https?:|www\./.test(t)) return null; // digits (phones, order numbers, prices, sizes), e-mail, links
  for (const [re, to] of PHRASES) t = t.replace(re, ` ${to} `);
  const words = t.match(/[a-zऀ-ॿ]+/g) || [];
  if (words.some((w) => PERSONAL_ONLY.has(w))) return null;
  const tokens = [...new Set(words.filter((w) => !STOP.has(w)))].sort();
  if (!tokens.length || tokens.length > MAX_TOKENS) return null;
  return { key: tokens.join(' '), tokens };
}

// words that show a question is about how the shop works (answer depends on settings, not on the products)
const FAQ_WORDS = new Set((
  'cod deliverycharge delivery deliver delivered payment pay onlinepay cash return returns exchange refund policy location address where located ' +
  'hours open close opening phone whatsapp contact email discount offer sale charge fee fees shipping time days nepal kathmandu ' +
  'order ordering signin login register account create ' +
  'dharan pokhara biratnagar ' +
  'cashondelivery'
).split(/\s+/).filter(Boolean));

const sha = (x: unknown) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 16);

/** What a shop-settings answer depends on: the store info the assistant reads (name, contact, delivery, payment, discounts, sales,
 *  category counts) plus the delivery / return texts. Changes whenever the owner changes any of it. */
export function settingsFingerprint(shop: ShopData): string {
  const s: any = shop.settings || {};
  let info: unknown = null;
  try { info = getStoreInfo(shop).result; } catch { /* fingerprint still changes with the texts below */ }
  return sha([CACHE_VERSION, info, onlinePaymentSummary(), s.shopName, s.deliveryInfo, s.returnPolicy]);
}

/** What a product answer depends on: every product's name, price, sizes, stock and category, plus the settings above. */
export function catalogFingerprint(shop: ShopData): string {
  const rows: unknown[] = [];
  for (const g of Array.isArray(shop.groups) ? shop.groups : []) {
    for (const it of (g as any)?.items || []) rows.push([it?.id, it?.name, it?.price, it?.isOutOfStock ? 1 : 0, it?.category, it?.subcategory, it?.gender, it?.availableSizes, it?.description]);
  }
  return sha([settingsFingerprint(shop), rows]);
}

const FAQ_TOOLS = new Set(['get_store_info']);
const CATALOG_TOOLS = new Set(['search_products', 'get_product_details', 'check_availability', 'pre_search']);

export interface SavedReply { reply: string; cards: ProductCard[]; kind: Kind; hits: number }
export interface Stats { entries: number; hits: number; misses: number; saved: number; skipped: number }

const jaccard = (a: string[], b: string[]): number => {
  const A = new Set(a), B = new Set(b); let i = 0; for (const x of A) if (B.has(x)) i++;
  return i / (A.size + B.size - i);
};

export class ReplyCache {
  private map = new Map<string, Entry>();
  private timer: NodeJS.Timeout | null = null;
  private counters = { hits: 0, misses: 0, saved: 0, skipped: 0 };

  constructor(private opts: { file?: string; max?: number; ttlDays?: number; now?: () => number; enabled?: boolean } = {}) {
    if (opts.file) {
      try {
        const r = readJsonDurable<{ entries: Entry[] }>(opts.file, (d) => d && Array.isArray(d.entries));
        for (const e of r.data?.entries || []) if (e && typeof e.key === 'string' && typeof e.reply === 'string' && (e.kind === 'faq' || e.kind === 'catalog')) this.map.set(this.id(e.kind, e.key), { ...e, cards: Array.isArray(e.cards) ? e.cards : [] });
      } catch { /* start empty */ }
    }
  }

  private get enabled() { return this.opts.enabled !== false; }
  private now() { return (this.opts.now || Date.now)(); }
  private id(kind: Kind, key: string) { return kind + '|' + key; }
  private fpFor(kind: Kind, shop: ShopData) { return kind === 'faq' ? settingsFingerprint(shop) : catalogFingerprint(shop); }
  private fresh(e: Entry, shop: ShopData) {
    const ttl = (this.opts.ttlDays ?? TTL_DAYS) * 86400000;
    return this.now() - new Date(e.createdAt).getTime() < ttl && e.fp === this.fpFor(e.kind, shop);
  }

  /** The saved reply for this chat, or null (ask the AI). Only a chat with a single message is ever answered from here. */
  lookup(messages: { role: string; text: string }[], shop: ShopData): SavedReply | null {
    if (!this.enabled || messages.length !== 1 || messages[0].role !== 'user') return null;
    const q = questionKey(messages[0].text);
    if (!q) return null;
    let found: Entry | undefined = this.map.get(this.id('faq', q.key)) ?? this.map.get(this.id('catalog', q.key));
    // slightly different wording of a shop-policy question ("cod delivery available kathmandu" / "cod delivery kathmandu"): same answer
    if (!found && q.tokens.length >= 3) {
      let best = 0;
      for (const e of this.map.values()) {
        if (e.kind !== 'faq') continue;
        const et = e.key.split(' ');
        if (et.length < 3) continue;
        const sim = jaccard(q.tokens, et);
        const diff = [...new Set([...q.tokens, ...et])].filter((w) => !(q.tokens.includes(w) && et.includes(w)));
        if (sim >= 0.8 && sim > best && diff.every((w) => w.length >= 3)) { best = sim; found = e; }
      }
    }
    if (!found || !this.fresh(found, shop)) { this.counters.misses++; return null; }
    found.hits++; found.lastHitAt = new Date(this.now()).toISOString();
    const fid = this.id(found.kind, found.key); this.map.delete(fid); this.map.set(fid, found); // most recently used goes to the end
    this.counters.hits++;
    this.persist();
    return { reply: found.reply, cards: found.cards, kind: found.kind, hits: found.hits };
  }

  /** Saves what the AI answered, when it is safe to reuse. Returns true when it was saved. */
  store(messages: { role: string; text: string }[], shop: ShopData, out: { reply: string; cards: ProductCard[]; orderDraft: unknown; toolCalls: string[]; model?: string }): boolean {
    if (!this.enabled) return false;
    const skip = () => { this.counters.skipped++; return false; };
    if (messages.length !== 1 || messages[0].role !== 'user') return skip();
    const q = questionKey(messages[0].text);
    if (!q || !out.reply || out.reply.trim().length < 2 || out.orderDraft) return skip();
    if (out.model === 'static-offtopic') return skip(); // already free
    const tools = out.toolCalls || [];
    if (tools.some((t) => !FAQ_TOOLS.has(t) && !CATALOG_TOOLS.has(t))) return skip(); // prepare_order, off_topic, anything unknown
    const usedCatalog = tools.some((t) => CATALOG_TOOLS.has(t));
    const faqQuestion = q.tokens.some((w) => FAQ_WORDS.has(w));
    // a policy question answered without any product lookup depends on the settings only; everything else also on the products
    const kind: Kind = !usedCatalog && (tools.some((t) => FAQ_TOOLS.has(t)) || faqQuestion) ? 'faq' : 'catalog';
    if (kind === 'catalog' && (out.cards?.length || 0) > 6) return skip();
    const e: Entry = { key: q.key, kind, fp: this.fpFor(kind, shop), reply: out.reply, cards: kind === 'catalog' ? (out.cards || []) : [], hits: 0, createdAt: new Date(this.now()).toISOString(), lastHitAt: new Date(this.now()).toISOString() };
    this.map.delete(this.id(kind === 'faq' ? 'catalog' : 'faq', q.key)); // one saved reply per question
    this.map.set(this.id(kind, q.key), e);
    this.evict();
    this.counters.saved++;
    this.persist();
    return true;
  }

  private evict() {
    const max = this.opts.max ?? MAX_ENTRIES;
    // the Map keeps insertion order and a used reply is moved to the end, so the first ones are the least recently used
    while (this.map.size > max) { const first = this.map.keys().next().value as string; this.map.delete(first); }
  }

  hydrate(entries: Entry[]) {
    if (!Array.isArray(entries)) return;
    this.map.clear();
    for (const e of entries) {
      if (e && typeof e.key === 'string' && typeof e.reply === 'string' && (e.kind === 'faq' || e.kind === 'catalog')) {
        this.map.set(this.id(e.kind, e.key), { ...e, cards: Array.isArray(e.cards) ? e.cards : [] });
      }
    }
    this.evict();
    if (this.opts.file) {
      try { writeJsonDurable(this.opts.file, { savedAt: new Date().toISOString(), entries: [...this.map.values()] }); } catch { /* best effort */ }
    }
  }

  private persist() {
    if (!this.opts.file || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 5000);
    this.timer.unref?.();
  }
  flush() {
    const entries = [...this.map.values()];
    void saveChatReplyCacheInSupabase(entries).catch(() => { /* best effort */ });
    if (!this.opts.file) return;
    try { writeJsonDurable(this.opts.file, { savedAt: new Date().toISOString(), entries }); } catch { /* the cache is only a shortcut */ }
  }
  countStale(shop: ShopData): number {
    let stale = 0;
    for (const e of this.map.values()) {
      if (!this.fresh(e, shop)) stale++;
    }
    return stale;
  }
  pruneStale(shop: ShopData): number {
    let removed = 0;
    for (const [k, e] of this.map.entries()) {
      if (!this.fresh(e, shop)) {
        this.map.delete(k);
        removed++;
      }
    }
    if (removed > 0) this.flush();
    return removed;
  }
  clear() { this.map.clear(); this.flush(); }
  stats(): Stats { return { entries: this.map.size, ...this.counters }; }
}

export const envReplyCacheEnabled = (env: NodeJS.ProcessEnv = process.env) => !/^(off|0|false|no)$/i.test(String(env.CHAT_REPLY_CACHE || ''));
