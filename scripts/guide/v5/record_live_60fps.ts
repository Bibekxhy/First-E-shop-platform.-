/**
 * Customer Guide V5 — Single-Browser Sequential 60fps Live Recorder
 * Records 100% authentic live interactions from http://localhost:3000 via headless Chromium CDP.
 * Runs ONE Chromium browser at a time (zero CPU contention!) with:
 *  - User's real 3D Pointing Hand PNG (pixel-exact fingertip alignment) on curved Bézier paths
 *  - User's real 3D Swipe Hand PNG for horizontal swipes, Pull-to-Refresh, and Ask AI tuck
 *  - Cinema Spotlight Dimming around key highlighted controls
 *  - Animated SVG Radial Press-and-Hold Meter
 *  - 60fps Gold & Emerald Celebration Sparkle Bursts on Favourites Heart & Confirm Order
 *  - Exact millisecond SFX event logging synced to the uploaded ElevenLabs narration timeline
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  ASSETS_DIR,
  CLIPS_DIR,
  SCENES_V5,
  SHOTS_DIR,
  TMP_ROOT,
  VIDEO_FPS,
  XFADE_SEC,
  type SceneSpecV5
} from './timeline.ts';

const CHROME_BIN =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const BASE_URL = 'http://localhost:3000';
const CDP_PORT = 9261;

export type SfxKind = 'tap' | 'swoosh' | 'swipe' | 'heart' | 'order_chime';
export interface SfxEvent {
  tSec: number;
  kind: SfxKind;
  sceneId: string;
}

const DEMO_CUSTOMER = {
  customerNumber: 'NP-804215',
  username: 'aarav_sharma',
  name: 'Aarav Sharma',
  phone: '9800001234',
  email: 'aarav.demo@example.com',
  emailVerified: true,
  hasLoginPin: true,
  district: 'Kathmandu',
  municipality: 'Kathmandu Metropolitan City',
  wardNo: '10',
  place: 'New Baneshwor',
  createdAt: new Date(Date.now() - 86400_000 * 7).toISOString()
};

interface SanitizedStore {
  groups: any[];
  settings: Record<string, any>;
}

async function loadEnrichedDemoStore(): Promise<SanitizedStore> {
  const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'data/store.json'), 'utf8'));
  const s = raw.settings || {};
  const now = Date.now();

  // Fetch all /api/img/* URLs once from localhost and inline as data: URIs inside the recorder's in-memory store.
  // Because LazyProductImage treats data: URIs as instant (bypassing the 2-slot network throttle queue),
  // 100% of product photos, extra angles, and category thumbnails render at full opacity from Frame 0 with ZERO gray placeholders!
  const imgCache = new Map<string, string>();
  const inlineImg = async (u: any): Promise<any> => {
    if (typeof u !== 'string' || !u.startsWith('/api/img/')) return u;
    if (imgCache.has(u)) return imgCache.get(u)!;
    try {
      const r = await fetch(`http://127.0.0.1:3000${u}`);
      if (r.ok) {
        const ct = r.headers.get('content-type') || 'image/jpeg';
        const buf = Buffer.from(await r.arrayBuffer());
        const uri = `data:${ct};base64,${buf.toString('base64')}`;
        imgCache.set(u, uri);
        return uri;
      }
    } catch { /* fallback to original url */ }
    return u;
  };

  const { ownerPasswordHash: _oph, servicePasskeyHash: _sph, recoveryEmail: _re, recoveryPhone: _rp, ...publicSettings } = s;
  const safeSettings: Record<string, any> = {
    ...publicSettings,
    shopName: s.shopName || 'Trend Ware Nepal',
    logoUrl: await inlineImg(s.logoUrl),
    location: s.location || 'Kathmandu, Nepal',
    phone: '9800000000',
    whatsapp: '+977-9800000000',
    email: 'support@trendwarenepal.demo',
    defaultDeliveryPhone: '9801122334',
    deliveryDriverPhones: ['9801122334'],
    deliveryFee: Number(s.deliveryFee) || 100,
    deliveryInfo: 'Kathmandu Valley: Rs. 100 (1–2 days). Outside Valley: Rs. 150–200 (2–4 days). Cash on Delivery across all 77 districts of Nepal.',
    returnPolicy: 'Easy size exchange within 3 days of delivery if unused with tags on.',
    pageDecor: {
      ...(s.pageDecor || {}),
      themeId: s.pageDecor?.themeId || 'winter-sale',
      effectLevel: 'festive',
      activationMode: 'always'
    },
    hideChatbot: false,
    categorySale: {
      ...(s.categorySale || {}),
      active: true,
      startedAt: now - 3600_000,
      endsAt: now + 18 * 3600_000,
      categoryIds: s.categorySale?.categoryIds?.length ? s.categorySale.categoryIds : ['men'],
      salePrice: s.categorySale?.salePrice || 888,
      themeId: s.categorySale?.themeId || 'big-sales'
    }
  };

  // Enrich in-memory copy of Multi Venus shirts so Full View showcases 2+ angles + smart Size & Fit chart + live stock + Related Products cleanly
  const rawGroups = Array.isArray(raw.groups) ? raw.groups : [];
  const groups: any[] = [];
  for (const g of rawGroups) {
    const mappedItems: any[] = [];
    for (const it of g.items || []) {
      const imageUrl = await inlineImg(it.imageUrl);
      const images = Array.isArray(it.images) ? await Promise.all(it.images.map(inlineImg)) : it.images;
      const backImages = Array.isArray(it.backImages) ? await Promise.all(it.backImages.map(inlineImg)) : it.backImages;
      const extraAngles = Array.isArray(it.extraAngles)
        ? await Promise.all(
            it.extraAngles.map((entry: any) =>
              Array.isArray(entry) ? Promise.all(entry.map(inlineImg)) : inlineImg(entry)
            )
          )
        : it.extraAngles;
      const baseIt = { ...it, imageUrl, images, backImages, extraAngles };
      if (it.id === 'item-1794916892780-ypfg' || /multi venus/i.test(it.name || '')) {
        mappedItems.push({
          ...baseIt,
          sizes: it.sizes?.length ? it.sizes : ['M', 'L', 'XL'],
          stock: typeof it.stock === 'number' && it.stock > 2 ? it.stock : 14,
          sizeStock: it.sizeStock || { M: 5, L: 6, XL: 3 },
          productCode: it.productCode || 'TW-MV108',
          sizeChart:
            typeof it.sizeChart === 'string' && it.sizeChart.trim()
              ? it.sizeChart
              : 'Size | Chest (in) | Length (in) | Shoulder (in)\nM | 40 | 28 | 17.5\nL | 42 | 29 | 18.5\nXL | 44 | 30 | 19.5'
        });
      } else if (it.category === 'men' && !it.sizes?.length) {
        mappedItems.push({ ...baseIt, sizes: ['M', 'L', 'XL'], stock: typeof it.stock === 'number' ? it.stock : 10 });
      } else {
        mappedItems.push(baseIt);
      }
    }
    groups.push({ ...g, items: mappedItems });
  }

  console.log(`[v5-rec] Pre-inlined ${imgCache.size} crisp product/logo images as instant data URIs`);
  return { groups, settings: safeSettings };
}

function pickMenProduct(store: SanitizedStore): any {
  for (const g of store.groups) {
    for (const it of g.items || []) {
      if (it.id === 'item-1794916892780-ypfg' || /multi venus/i.test(it.name || '')) return it;
    }
  }
  for (const g of store.groups) {
    for (const it of g.items || []) {
      if (!it.isOutOfStock) return it;
    }
  }
  return { id: 'demo-1', name: 'Classic Cotton Shirt', price: 1450, imageUrl: '', category: 'men' };
}

function buildDemoOrders(store: SanitizedStore, includeConfirmed209: boolean) {
  const first = pickMenProduct(store);
  const allItems = store.groups.flatMap((g) => g.items || []).filter((i) => i && !i.isOutOfStock);
  const second = allItems.find((i) => i.id !== first.id) || first;
  const now = Date.now();
  const fee = Number(store.settings.deliveryFee) || 150;

  const list: any[] = [];
  if (includeConfirmed209) {
    list.push({
      id: 'ord-v5-209',
      orderNumber: 209,
      orderToken: 'TW-209A',
      customerNumber: DEMO_CUSTOMER.customerNumber,
      customerName: DEMO_CUSTOMER.name,
      phone: DEMO_CUSTOMER.phone,
      district: DEMO_CUSTOMER.district,
      municipality: DEMO_CUSTOMER.municipality,
      wardNo: DEMO_CUSTOMER.wardNo,
      place: DEMO_CUSTOMER.place,
      status: 'accepted',
      createdAt: new Date(now - 12 * 60_000).toISOString(),
      acceptedAt: new Date(now - 1 * 60_000).toISOString(),
      updatedAt: new Date(now - 30_000).toISOString(),
      subtotalPrice: Number(first.price) || 888,
      totalPrice: Number(first.price) || 888,
      deliveryCharge: fee,
      items: [
        {
          productId: first.id,
          name: first.name,
          imageUrl: first.imageUrl || first.images?.[0] || '',
          price: Number(first.price) || 888,
          quantity: 2,
          selectedSize: 'L',
          category: first.category || 'men',
          token: 'TW-209A'
        }
      ]
    });
    list.push({
      id: 'ord-v5-210',
      orderNumber: 210,
      orderToken: 'TW-210C',
      customerNumber: DEMO_CUSTOMER.customerNumber,
      customerName: DEMO_CUSTOMER.name,
      phone: DEMO_CUSTOMER.phone,
      district: DEMO_CUSTOMER.district,
      municipality: DEMO_CUSTOMER.municipality,
      wardNo: DEMO_CUSTOMER.wardNo,
      place: DEMO_CUSTOMER.place,
      status: 'pending',
      createdAt: new Date(now - 4 * 60_000).toISOString(),
      updatedAt: new Date(now - 4 * 60_000).toISOString(),
      subtotalPrice: Number(second.price) || 1250,
      totalPrice: Number(second.price) || 1250,
      deliveryCharge: fee,
      items: [
        {
          productId: second.id,
          name: second.name,
          imageUrl: second.imageUrl || second.images?.[0] || '',
          price: Number(second.price) || 1250,
          quantity: 1,
          selectedSize: 'M',
          category: second.category || 'accessories',
          token: 'TW-210C'
        }
      ]
    });
  }
  list.push({
    id: 'ord-v5-204',
    orderNumber: 204,
    orderToken: 'TW-204B',
    customerNumber: DEMO_CUSTOMER.customerNumber,
    customerName: DEMO_CUSTOMER.name,
    phone: DEMO_CUSTOMER.phone,
    district: DEMO_CUSTOMER.district,
    municipality: DEMO_CUSTOMER.municipality,
    wardNo: DEMO_CUSTOMER.wardNo,
    place: DEMO_CUSTOMER.place,
    status: 'completed',
    createdAt: new Date(now - 10 * 3600_000).toISOString(),
    acceptedAt: new Date(now - 9 * 3600_000).toISOString(),
    packingAt: new Date(now - 8 * 3600_000).toISOString(),
    outForDeliveryAt: new Date(now - 6 * 3600_000).toISOString(),
    deliveredAt: new Date(now - 4 * 3600_000).toISOString(),
    completedAt: new Date(now - 4 * 3600_000).toISOString(),
    updatedAt: new Date(now - 4 * 3600_000).toISOString(),
    subtotalPrice: Number(second.price) || 1650,
    totalPrice: Number(second.price) || 1650,
    deliveryCharge: fee,
    items: [
      {
        productId: second.id,
        name: second.name,
        imageUrl: second.imageUrl || second.images?.[0] || '',
        price: Number(second.price) || 1650,
        quantity: 1,
        selectedSize: 'L',
        category: second.category || 'men',
        token: 'TW-204B'
      }
    ]
  });
  return list;
}

class CDPClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  private listeners = new Map<string, Array<(params: any) => void>>();

  constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        const cbs = this.listeners.get(msg.method) || [];
        for (const cb of cbs) cb(msg.params);
      }
    });
  }

  send(method: string, params: Record<string, any> = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method: string, cb: (params: any) => void): () => void {
    const arr = this.listeners.get(method) || [];
    arr.push(cb);
    this.listeners.set(method, arr);
    return () => {
      const cur = this.listeners.get(method) || [];
      this.listeners.set(method, cur.filter((x) => x !== cb));
    };
  }

  close(): void {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForChrome(port: number): Promise<string> {
  for (let i = 0; i < 45; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const pages = (await res.json()) as any[];
        const page = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch { /* wait */ }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for Chromium CDP on port ${port}`);
}

async function connectCDP(wsUrl: string): Promise<CDPClient> {
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', (e) => reject(e));
  });
  return new CDPClient(ws);
}

/**
 * Builds the V5 Studio Motion-Graphics DOM Engine using the user's ACTUAL uploaded transparent PNGs!
 */
function buildMotionPointerScript(pointerDataUri: string, swipeDataUri: string, isMobile: boolean): string {
  const handSize = isMobile ? 48 : 56;
  const swipeSize = isMobile ? 64 : 74;
  // Measured exact fingertip of pointer_hand PNG: tipX=220/1024, tipY=211/1024
  const tipOffX = Math.round((220 / 1024) * handSize);
  const tipOffY = Math.round((211 / 1024) * handSize);

  return `
(() => {
  if (window.__v5MotionReady) return;
  window.__v5MotionReady = true;

  const style = document.createElement('style');
  style.textContent = \`
    #__v5_hand {
      position: fixed; top: 0; left: 0;
      width: ${handSize}px; height: ${handSize}px;
      margin-left: -${tipOffX}px; margin-top: -${tipOffY}px;
      pointer-events: none;
      z-index: 2147483647;
      transform: translate3d(-140px, -140px, 0) scale(1);
      transform-origin: ${tipOffX}px ${tipOffY}px;
      filter: drop-shadow(0 6px 14px rgba(0,0,0,0.42));
      opacity: 0;
      transition: opacity 180ms ease;
      will-change: transform, opacity;
    }
    #__v5_hand.pressing {
      filter: drop-shadow(0 3px 8px rgba(16,185,129,0.55));
    }
    #__v5_swipe_hand {
      position: fixed; top: 0; left: 0;
      width: ${swipeSize}px; height: ${swipeSize}px;
      margin-left: -${Math.round(swipeSize * 0.6)}px; margin-top: -${Math.round(swipeSize * 0.25)}px;
      pointer-events: none;
      z-index: 2147483647;
      opacity: 0;
      filter: drop-shadow(0 8px 18px rgba(16,185,129,0.45));
      will-change: transform, opacity;
    }
    .__v5_ripple {
      position: fixed;
      width: 24px; height: 24px;
      margin-left: -12px; margin-top: -12px;
      border-radius: 9999px;
      border: 3px solid #34d399;
      background: rgba(16, 185, 129, 0.22);
      box-shadow: 0 0 22px rgba(52, 211, 153, 0.72);
      pointer-events: none;
      z-index: 2147483646;
      animation: __v5Ripple 560ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }
    .__v5_ripple.gold {
      border-color: #fbbf24;
      background: rgba(251, 191, 36, 0.16);
      box-shadow: 0 0 24px rgba(251, 191, 36, 0.65);
      animation-delay: 85ms;
    }
    @keyframes __v5Ripple {
      0% { transform: scale(0.45); opacity: 1; }
      100% { transform: scale(3.2); opacity: 0; }
    }
    #__v5_spotlight {
      position: fixed;
      border-radius: 13px;
      border: 2.5px solid #34d399;
      background: rgba(16, 185, 129, 0.08);
      box-shadow: 0 0 0 4px rgba(52, 211, 153, 0.24), 0 0 28px rgba(16, 185, 129, 0.48);
      pointer-events: none;
      z-index: 2147483643;
      transition: left 240ms cubic-bezier(0.22,1,0.36,1), top 240ms cubic-bezier(0.22,1,0.36,1), width 240ms cubic-bezier(0.22,1,0.36,1), height 240ms cubic-bezier(0.22,1,0.36,1), opacity 220ms ease, box-shadow 260ms ease;
      opacity: 0;
    }
    #__v5_spotlight.cinema-dim {
      border-color: #fbbf24;
      box-shadow: 0 0 0 4px rgba(251, 191, 36, 0.32), 0 0 32px rgba(52, 211, 153, 0.55), 0 0 0 9999px rgba(3, 9, 18, 0.48);
    }
    #__v5_callout {
      position: fixed;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 13px;
      border-radius: 11px;
      background: rgba(9, 16, 28, 0.92);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      border: 1.5px solid rgba(52, 211, 153, 0.85);
      color: #f8fafc;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: ${isMobile ? 11.5 : 13}px;
      font-weight: 700;
      letter-spacing: 0.015em;
      white-space: nowrap;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.52), 0 0 18px rgba(16, 185, 129, 0.34);
      pointer-events: none;
      z-index: 2147483645;
      transition: left 220ms cubic-bezier(0.22,1,0.36,1), top 220ms cubic-bezier(0.22,1,0.36,1), opacity 180ms ease, transform 220ms cubic-bezier(0.22,1,0.36,1);
      opacity: 0;
    }
    #__v5_callout .__dot {
      width: 7px; height: 7px; border-radius: 9999px;
      background: linear-gradient(135deg, #34d399, #fbbf24);
      box-shadow: 0 0 10px #34d399;
      flex-shrink: 0;
    }
    #__v5_callout::after {
      content: '';
      position: absolute;
      width: 10px; height: 10px;
      background: rgba(9, 16, 28, 0.92);
      border-right: 1.5px solid rgba(52, 211, 153, 0.85);
      border-bottom: 1.5px solid rgba(52, 211, 153, 0.85);
      transform: rotate(45deg);
    }
    #__v5_callout.pos-top::after { left: 50%; margin-left: -5px; bottom: -6px; }
    #__v5_callout.pos-bottom::after { left: 50%; margin-left: -5px; top: -6px; transform: rotate(225deg); }
    #__v5_hold_ring {
      position: fixed;
      width: 68px; height: 68px;
      margin-left: -34px; margin-top: -34px;
      pointer-events: none;
      z-index: 2147483646;
      opacity: 0;
      transition: opacity 150ms ease;
    }
    .__v5_spark {
      position: fixed;
      width: 8px; height: 8px;
      margin-left: -4px; margin-top: -4px;
      border-radius: 9999px;
      pointer-events: none;
      z-index: 2147483647;
      will-change: transform, opacity;
    }
    #__v5_hb {
      position: fixed; right: 0; bottom: 0;
      width: 2px; height: 2px;
      background: #10b981;
      pointer-events: none;
      z-index: 2147483640;
      animation: __v5Hb 0.5s linear infinite;
    }
    @keyframes __v5Hb {
      0% { opacity: 0.01; }
      50% { opacity: 0.03; }
      100% { opacity: 0.01; }
    }
  \`;
  document.head.appendChild(style);

  const hb = document.createElement('div');
  hb.id = '__v5_hb';
  document.body.appendChild(hb);

  const spotlight = document.createElement('div');
  spotlight.id = '__v5_spotlight';
  document.body.appendChild(spotlight);

  const callout = document.createElement('div');
  callout.id = '__v5_callout';
  callout.innerHTML = '<span class="__dot"></span><span class="__label"></span>';
  document.body.appendChild(callout);

  const holdRing = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  holdRing.id = '__v5_hold_ring';
  holdRing.setAttribute('viewBox', '0 0 68 68');
  holdRing.innerHTML = '<circle cx="34" cy="34" r="28" fill="rgba(16,185,129,0.14)" stroke="rgba(255,255,255,0.25)" stroke-width="4"/><circle id="__v5_hold_arc" cx="34" cy="34" r="28" fill="none" stroke="#34d399" stroke-width="5" stroke-linecap="round" stroke-dasharray="176" stroke-dashoffset="176" transform="rotate(-90 34 34)"/>';
  document.body.appendChild(holdRing);

  const hand = document.createElement('img');
  hand.id = '__v5_hand';
  hand.src = ${JSON.stringify(pointerDataUri)};
  document.body.appendChild(hand);

  const swipeHand = document.createElement('img');
  swipeHand.id = '__v5_swipe_hand';
  swipeHand.src = ${JSON.stringify(swipeDataUri)};
  document.body.appendChild(swipeHand);

  let curX = window.innerWidth * 0.55;
  let curY = window.innerHeight * 0.65;

  window.__v5MoveTo = (tx, ty, durationMs = 340) => new Promise((resolve) => {
    hand.style.opacity = '1';
    const sx = curX;
    const sy = curY;
    // Slight natural upward/sideways Bézier curve arc
    const mx = (sx + tx) / 2 + (ty - sy) * 0.14;
    const my = (sy + ty) / 2 - Math.min(48, Math.hypot(tx - sx, ty - sy) * 0.16);
    const t0 = performance.now();
    const dur = Math.max(120, durationMs);
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      const u = 1 - e;
      const x = u * u * sx + 2 * u * e * mx + e * e * tx;
      const y = u * u * sy + 2 * u * e * my + e * e * ty;
      curX = x;
      curY = y;
      hand.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(1)';
      if (p < 1) requestAnimationFrame(step);
      else resolve(true);
    };
    requestAnimationFrame(step);
  });

  window.__v5TapAt = (x, y) => {
    curX = x;
    curY = y;
    hand.style.opacity = '1';
    hand.classList.add('pressing');
    hand.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(0.84) rotate(-6deg)';
    for (const cls of ['__v5_ripple', '__v5_ripple gold']) {
      const r = document.createElement('div');
      r.className = cls;
      r.style.left = Math.round(x) + 'px';
      r.style.top = Math.round(y) + 'px';
      document.body.appendChild(r);
      setTimeout(() => r.remove(), 700);
    }
    setTimeout(() => {
      hand.classList.remove('pressing');
      hand.style.transform = 'translate3d(' + curX.toFixed(1) + 'px,' + curY.toFixed(1) + 'px,0) scale(1)';
    }, 150);
  };

  window.__v5SparkleBurst = (x, y, count = 18) => {
    const colors = ['#34d399', '#fbbf24', '#fef08a', '#10b981', '#ffffff'];
    for (let i = 0; i < count; i++) {
      const el = document.createElement('div');
      el.className = '__v5_spark';
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
      const dist = 34 + Math.random() * 58;
      const dx = Math.cos(angle) * dist;
      const dy = Math.sin(angle) * dist - 14;
      const sz = 5 + Math.random() * 6;
      el.style.width = sz + 'px';
      el.style.height = sz + 'px';
      el.style.background = colors[i % colors.length];
      el.style.boxShadow = '0 0 10px ' + colors[i % colors.length];
      el.style.left = Math.round(x) + 'px';
      el.style.top = Math.round(y) + 'px';
      document.body.appendChild(el);
      const t0 = performance.now();
      const dur = 620 + Math.random() * 240;
      const anim = (now) => {
        const p = Math.min(1, (now - t0) / dur);
        const e = 1 - Math.pow(1 - p, 3);
        el.style.transform = 'translate3d(' + (dx * e).toFixed(1) + 'px,' + (dy * e + 24 * p * p).toFixed(1) + 'px,0) scale(' + (1 - p * 0.85).toFixed(2) + ')';
        el.style.opacity = String((1 - p).toFixed(2));
        if (p < 1) requestAnimationFrame(anim);
        else el.remove();
      };
      requestAnimationFrame(anim);
    }
  };

  window.__v5HoldRing = (x, y, durationMs = 700) => new Promise((resolve) => {
    holdRing.style.left = Math.round(x) + 'px';
    holdRing.style.top = Math.round(y) + 'px';
    holdRing.style.opacity = '1';
    hand.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(0.86) rotate(-5deg)';
    const arc = document.getElementById('__v5_hold_arc');
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / durationMs);
      if (arc) arc.setAttribute('stroke-dashoffset', String((176 * (1 - p)).toFixed(1)));
      if (p < 1) requestAnimationFrame(step);
      else {
        holdRing.style.opacity = '0';
        hand.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(1)';
        resolve(true);
      }
    };
    requestAnimationFrame(step);
  });

  window.__v5SwipeGesture = (x1, y1, x2, y2, durationMs = 580) => new Promise((resolve) => {
    hand.style.opacity = '0';
    swipeHand.style.opacity = '1';
    const flipX = x2 < x1 ? -1 : 1;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      const x = x1 + (x2 - x1) * e;
      const y = y1 + (y2 - y1) * e;
      swipeHand.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scaleX(' + flipX + ')';
      if (p < 1) requestAnimationFrame(step);
      else {
        swipeHand.style.opacity = '0';
        curX = x2;
        curY = y2;
        resolve(true);
      }
    };
    requestAnimationFrame(step);
  });

  window.__v5Spotlight = (rect, label, cinemaDim = false) => {
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      spotlight.style.opacity = '0';
      spotlight.classList.remove('cinema-dim');
      callout.style.opacity = '0';
      return;
    }
    const pad = 6;
    const sx = Math.max(2, rect.left - pad);
    const sy = Math.max(2, rect.top - pad);
    const sw = Math.min(window.innerWidth - sx - 2, rect.width + pad * 2);
    const sh = Math.min(window.innerHeight - sy - 2, rect.height + pad * 2);
    spotlight.style.left = Math.round(sx) + 'px';
    spotlight.style.top = Math.round(sy) + 'px';
    spotlight.style.width = Math.round(sw) + 'px';
    spotlight.style.height = Math.round(sh) + 'px';
    spotlight.classList.toggle('cinema-dim', Boolean(cinemaDim));
    spotlight.style.opacity = '1';

    if (label) {
      callout.querySelector('.__label').textContent = label;
      callout.style.opacity = '1';
      const cw = callout.offsetWidth || 130;
      const ch = callout.offsetHeight || 30;
      const cx = Math.min(window.innerWidth - cw - 8, Math.max(8, rect.left + rect.width / 2 - cw / 2));
      const placeAbove = sy > ch + 22;
      const cy = placeAbove ? sy - ch - 13 : Math.min(window.innerHeight - ch - 8, sy + sh + 13);
      callout.className = placeAbove ? 'pos-top' : 'pos-bottom';
      callout.style.left = Math.round(cx) + 'px';
      callout.style.top = Math.round(cy) + 'px';
    } else {
      callout.style.opacity = '0';
    }
  };

  window.__v5Clear = () => {
    spotlight.style.opacity = '0';
    spotlight.classList.remove('cinema-dim');
    callout.style.opacity = '0';
  };
  window.__v5HideHand = () => {
    hand.style.opacity = '0';
    swipeHand.style.opacity = '0';
    window.__v5Clear();
  };
})();
`;
}

async function evalJs(cdp: CDPClient, expr: string): Promise<any> {
  const res = await cdp.send('Runtime.evaluate', {
    expression: expr,
    returnByValue: true,
    awaitPromise: true
  });
  return res?.result?.value;
}

interface ActionCtx {
  cdp: CDPClient;
  pointerScript: string;
  isMobile: boolean;
  onSfx?: (kind: SfxKind) => void;
}

async function ensurePointer(ctx: ActionCtx): Promise<void> {
  await evalJs(ctx.cdp, ctx.pointerScript);
}

async function clearSpotlight(ctx: ActionCtx): Promise<void> {
  await evalJs(ctx.cdp, `window.__v5Clear && window.__v5Clear()`);
}

async function spotlightEl(
  ctx: ActionCtx,
  finderJs: string,
  label: string,
  holdMs = 520,
  cinemaDim = false,
  scrollIntoView = false
): Promise<boolean> {
  await ensurePointer(ctx);
  const rect = await evalJs(
    ctx.cdp,
    `(() => {
      const el = (${finderJs});
      if (!el) return null;
      ${scrollIntoView ? "el.scrollIntoView({ behavior: 'smooth', block: 'center' });" : ''}
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    })()`
  );
  if (!rect) return false;
  if (scrollIntoView) await sleep(280);
  const rect2 = scrollIntoView
    ? await evalJs(
        ctx.cdp,
        `(() => {
          const el = (${finderJs});
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return r.width > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
        })()`
      )
    : rect;
  const r = rect2 || rect;
  await evalJs(ctx.cdp, `window.__v5Spotlight(${JSON.stringify(r)}, ${JSON.stringify(label)}, ${Boolean(cinemaDim)})`);
  await evalJs(ctx.cdp, `window.__v5MoveTo(${r.left + r.width / 2}, ${r.top + r.height / 2}, 320)`);
  await sleep(holdMs);
  return true;
}

async function findAndClick(
  ctx: ActionCtx,
  finderJs: string,
  label = '',
  opts: {
    pauseAfterMs?: number;
    scrollIntoView?: boolean;
    cinemaDim?: boolean;
    sfx?: SfxKind;
    sparkle?: boolean;
  } = {}
): Promise<boolean> {
  const { pauseAfterMs = 460, scrollIntoView = true, cinemaDim = false, sfx = 'tap', sparkle = false } = opts;
  await ensurePointer(ctx);
  const rect = await evalJs(
    ctx.cdp,
    `(() => {
      const el = (${finderJs});
      if (!el) return null;
      ${scrollIntoView ? "el.scrollIntoView({ behavior: 'instant', block: 'center' });" : ''}
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    })()`
  );
  if (!rect) return false;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  await evalJs(ctx.cdp, `window.__v5Spotlight(${JSON.stringify(rect)}, ${JSON.stringify(label)}, ${Boolean(cinemaDim)})`);
  await evalJs(ctx.cdp, `window.__v5MoveTo(${cx}, ${cy}, 300)`);
  await sleep(160);
  await evalJs(ctx.cdp, `window.__v5TapAt(${cx}, ${cy})`);
  if (sparkle) await evalJs(ctx.cdp, `window.__v5SparkleBurst(${cx}, ${cy}, 20)`);
  ctx.onSfx?.(sfx);
  await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy });
  await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 });
  await sleep(55);
  await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 });
  await sleep(pauseAfterMs);
  await clearSpotlight(ctx);
  return true;
}

async function pressAndHoldCard(ctx: ActionCtx, finderJs: string, label: string): Promise<boolean> {
  await ensurePointer(ctx);
  const rect = await evalJs(
    ctx.cdp,
    `(() => {
      const el = (${finderJs});
      if (!el) return null;
      el.scrollIntoView({ behavior: 'instant', block: 'center' });
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    })()`
  );
  if (!rect) return false;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  await evalJs(ctx.cdp, `window.__v5Spotlight(${JSON.stringify(rect)}, ${JSON.stringify(label)}, true)`);
  await evalJs(ctx.cdp, `window.__v5MoveTo(${cx}, ${cy}, 320)`);
  await evalJs(ctx.cdp, `window.__v5HoldRing(${cx}, ${cy}, 680)`);
  // Trigger actual open full-view seamlessly right as the radial hold ring reaches 100%!
  await evalJs(ctx.cdp, `window.__v5TapAt(${cx}, ${cy})`);
  ctx.onSfx?.('swoosh');
  await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 });
  await sleep(55);
  await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 });
  await sleep(360);
  // If gallery zoom preview opened first, tap its Full-Screen View button immediately
  const expandBtn = `document.querySelector('[data-testid="zoom-modal-full-view-btn"]')`;
  const hasExpand = await evalJs(ctx.cdp, `Boolean(${expandBtn})`);
  if (hasExpand) {
    await findAndClick(ctx, expandBtn, 'Full View', { pauseAfterMs: 420, scrollIntoView: false, sfx: 'swoosh' });
  }
  await clearSpotlight(ctx);
  return true;
}

async function clearAndType(
  ctx: ActionCtx,
  finderJs: string,
  text: string,
  label = '',
  charDelayMs = 32,
  cinemaDim = false
): Promise<boolean> {
  const clicked = await findAndClick(ctx, finderJs, label, { pauseAfterMs: 90, cinemaDim, sfx: 'tap' });
  if (!clicked) return false;
  await evalJs(
    ctx.cdp,
    `(() => {
      const el = (${finderJs});
      if (!el) return;
      el.focus();
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, '');
      else el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`
  );
  await sleep(50);
  for (const ch of text) {
    await ctx.cdp.send('Input.insertText', { text: ch });
    await sleep(charDelayMs);
  }
  return true;
}

async function smoothScroll(cdp: CDPClient, targetY: number, durationMs = 700): Promise<void> {
  await evalJs(
    cdp,
    `new Promise((resolve) => {
      const startY = window.scrollY;
      const diff = (${targetY}) - startY;
      const t0 = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - t0) / ${durationMs});
        const ease = 1 - Math.pow(1 - p, 3);
        window.scrollTo(0, startY + diff * ease);
        if (p < 1) requestAnimationFrame(step);
        else resolve(true);
      };
      requestAnimationFrame(step);
    })`
  );
}

async function smoothScrollContainer(cdp: CDPClient, selectorJs: string, targetTop: number, durationMs = 680): Promise<void> {
  await evalJs(
    cdp,
    `new Promise((resolve) => {
      const el = (${selectorJs});
      if (!el) return resolve(false);
      const startY = el.scrollTop;
      const diff = (${targetTop}) - startY;
      const t0 = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - t0) / ${durationMs});
        const ease = 1 - Math.pow(1 - p, 3);
        el.scrollTop = startY + diff * ease;
        if (p < 1) requestAnimationFrame(step);
        else resolve(true);
      };
      requestAnimationFrame(step);
    })`
  );
}

async function smoothHorizScroll(cdp: CDPClient, selectorJs: string, deltaX: number, durationMs = 720): Promise<void> {
  await evalJs(
    cdp,
    `new Promise((resolve) => {
      const el = (${selectorJs});
      if (!el) return resolve(false);
      const startX = el.scrollLeft;
      const t0 = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - t0) / ${durationMs});
        const ease = 1 - Math.pow(1 - p, 3);
        el.scrollLeft = startX + (${deltaX}) * ease;
        if (p < 1) requestAnimationFrame(step);
        else resolve(true);
      };
      requestAnimationFrame(step);
    })`
  );
}

interface BeatMark {
  id: string;
  rawStartMs: number;
  rawEndMs: number;
  targetStartSec: number;
  targetEndSec: number;
}

interface ScreencastRecorder {
  stopAndEncode: (
    outMp4: string,
    targetSec: number,
    beatMarks: BeatMark[],
    saveFrameAtRatio?: { path: string; ratio: number }
  ) => Promise<{ frames: number; effFps: number }>;
}

async function startLiveRecording(cdp: CDPClient, tag: string, maxW: number, maxH: number): Promise<ScreencastRecorder> {
  const framesDir = path.join(TMP_ROOT, `frames_${tag}_${Date.now()}`);
  fs.mkdirSync(framesDir, { recursive: true });
  const frames: Array<{ file: string; ts: number }> = [];
  const pendingWrites: Promise<void>[] = [];
  let idx = 0;

  const captureNow = async () => {
    try {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
      if (shot?.data) {
        const file = path.join(framesDir, `f_${String(idx++).padStart(6, '0')}.jpg`);
        frames.push({ file, ts: Date.now() });
        pendingWrites.push(fs.promises.writeFile(file, Buffer.from(shot.data, 'base64')).catch(() => {}));
      }
    } catch { /* ignore */ }
  };

  const unsub = cdp.on('Page.screencastFrame', (params: any) => {
    // Immediate ACK before disk write so Chromium compositor pushes max native FPS smoothly!
    void cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
    try {
      const file = path.join(framesDir, `f_${String(idx++).padStart(6, '0')}.jpg`);
      frames.push({ file, ts: Date.now() });
      pendingWrites.push(fs.promises.writeFile(file, Buffer.from(params.data, 'base64')).catch(() => {}));
    } catch { /* ignore */ }
  });

  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 86,
    maxWidth: maxW,
    maxHeight: maxH,
    everyNthFrame: 1
  });

  await sleep(120);
  if (frames.length === 0) await captureNow();

  return {
    stopAndEncode: async (outMp4, targetSec, beatMarks, saveFrameAtRatio) => {
      try { await cdp.send('Page.stopScreencast'); } catch { /* ignore */ }
      unsub();
      await Promise.all(pendingWrites);
      if (frames.length === 0) {
        await captureNow();
        await Promise.all(pendingWrites);
      }
      frames.sort((a, b) => a.ts - b.ts);

      if (saveFrameAtRatio) {
        fs.mkdirSync(path.dirname(saveFrameAtRatio.path), { recursive: true });
        const pick = Math.min(frames.length - 1, Math.max(0, Math.floor(frames.length * saveFrameAtRatio.ratio)));
        fs.copyFileSync(frames[pick].file, saveFrameAtRatio.path);
      }

      const lines: string[] = ['ffconcat version 1.0'];
      let lastFile = frames[0].file;
      const emit = (filePath: string, durSec: number) => {
        if (durSec < 0.004) return;
        lines.push(`file '${filePath.replace(/'/g, "'\\''")}'`);
        lines.push(`duration ${durSec.toFixed(5)}`);
        lastFile = filePath;
      };
      const latestBefore = (tsMs: number): string => {
        let best = frames[0].file;
        for (const f of frames) {
          if (f.ts <= tsMs) best = f.file;
          else break;
        }
        return best;
      };

      const firstStart = beatMarks.length > 0 ? beatMarks[0].targetStartSec : 0;
      if (firstStart > 0.01) emit(frames[0].file, firstStart);

      for (let b = 0; b < beatMarks.length; b++) {
        const bm = beatMarks[b];
        const segDur = Math.max(0.05, bm.targetEndSec - bm.targetStartSec);
        const rawSpan = Math.max(100, bm.rawEndMs - bm.rawStartMs);
        const scale = segDur / (rawSpan / 1000);
        const segFrames = frames.filter((f) => f.ts >= bm.rawStartMs && f.ts <= bm.rawEndMs);
        const anchor = latestBefore(bm.rawStartMs);

        if (segFrames.length === 0) {
          emit(anchor, segDur);
          continue;
        }
        let emitted = 0;
        if (segFrames[0].ts > bm.rawStartMs + 16) {
          const lead = Math.max(0.008, ((segFrames[0].ts - bm.rawStartMs) / 1000) * scale);
          emit(anchor, Math.min(lead, segDur * 0.5));
          emitted += Math.min(lead, segDur * 0.5);
        }
        for (let i = 0; i < segFrames.length; i++) {
          const cur = segFrames[i];
          const nextTs = i + 1 < segFrames.length ? Math.max(cur.ts + 8, segFrames[i + 1].ts) : bm.rawEndMs;
          let stepDur = Math.max(0.008, ((nextTs - cur.ts) / 1000) * scale);
          if (i === segFrames.length - 1 || emitted + stepDur > segDur - 0.008) {
            stepDur = Math.max(0.008, segDur - emitted);
          }
          emit(cur.file, stepDur);
          emitted += stepDur;
          if (emitted >= segDur - 0.003) break;
        }
        if (emitted < segDur - 0.008) emit(segFrames[segFrames.length - 1].file, segDur - emitted);
        if (b + 1 < beatMarks.length) {
          const gap = beatMarks[b + 1].targetStartSec - bm.targetEndSec;
          if (gap > 0.008) emit(segFrames[segFrames.length - 1].file, gap);
        }
      }

      const lastEnd = beatMarks.length > 0 ? beatMarks[beatMarks.length - 1].targetEndSec : 0;
      const tailHold = Math.max(0.05, targetSec - lastEnd + 0.4);
      emit(lastFile, tailHold);
      lines.push(`file '${lastFile.replace(/'/g, "'\\''")}'`);

      const concatPath = path.join(framesDir, 'list.ffconcat');
      fs.writeFileSync(concatPath, lines.join('\n'), 'utf8');

      const effFps = Number((frames.length / Math.max(1, targetSec)).toFixed(1));
      execFileSync(
        'ffmpeg',
        [
          '-y', '-loglevel', 'error',
          '-f', 'concat', '-safe', '0', '-i', concatPath,
          '-vf', `minterpolate=fps=${VIDEO_FPS}:mi_mode=blend,scale=${maxW}:${maxH}:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2`,
          '-vsync', 'cfr',
          '-r', String(VIDEO_FPS),
          '-t', targetSec.toFixed(3),
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', '17',
          '-pix_fmt', 'yuv420p',
          '-an',
          outMp4
        ],
        { stdio: 'pipe' }
      );
      fs.rmSync(framesDir, { recursive: true, force: true });
      console.log(`[v5-rec]   ${tag}: ${frames.length} real frames (~${effFps} native fps -> ${VIDEO_FPS}fps CFR)`);
      return { frames: frames.length, effFps };
    }
  };
}

interface MockState {
  customerRole: 'guest' | 'customer';
  portalMode: 'customer' | 'service';
  orders: any[];
  ov: number;
  directThreads: Record<string, any[]>;
}

async function attachApiIntercept(cdp: CDPClient, store: SanitizedStore, state: MockState): Promise<void> {
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  cdp.on('Runtime.exceptionThrown', (p) => {
    console.warn('[v5-page-exc]', p?.exceptionDetails?.text, p?.exceptionDetails?.exception?.description || '');
  });
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p?.type === 'error') {
      console.warn('[v5-page-err]', (p.args || []).map((a: any) => a.value || a.description || '').join(' '));
    }
  });
  await cdp.send('Fetch.enable', {
    patterns: [
      { urlPattern: `${BASE_URL}/api/auth/session*` },
      { urlPattern: `${BASE_URL}/api/sync*` },
      { urlPattern: `${BASE_URL}/api/orders*` },
      { urlPattern: `${BASE_URL}/api/promos*` },
      { urlPattern: `${BASE_URL}/api/presence/*` },
      { urlPattern: `${BASE_URL}/api/chat*` },
      { urlPattern: `${BASE_URL}/api/direct-chat*` },
      { urlPattern: `${BASE_URL}/api/feedback*` },
      { urlPattern: `${BASE_URL}/api/chatbot*` },
      { urlPattern: `${BASE_URL}/api/customer/*` },
      { urlPattern: `${BASE_URL}/api/customers/*` },
      { urlPattern: `${BASE_URL}/api/ai*` }
    ]
  });

  const sampleMen = pickMenProduct(store);

  cdp.on('Fetch.requestPaused', async (ev) => {
    const url: string = ev.request.url;
    const method: string = ev.request.method;
    const respondJson = async (bodyObj: any, status = 200) => {
      try {
        await cdp.send('Fetch.fulfillRequest', {
          requestId: ev.requestId,
          responseCode: status,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json; charset=utf-8' },
            { name: 'Cache-Control', value: 'no-store' }
          ],
          body: Buffer.from(JSON.stringify(bodyObj), 'utf8').toString('base64')
        });
      } catch { /* canceled */ }
    };

    if (url.includes('/api/auth/session')) {
      if (state.portalMode === 'service') {
        return respondJson({
          ok: true,
          authenticated: true,
          role: 'service',
          session: {
            role: 'service',
            userId: 'manager_demo',
            expiresAt: Date.now() + 3600_000
          }
        });
      }
      if (state.customerRole === 'guest') return respondJson({ ok: true, authenticated: false });
      return respondJson({
        ok: true,
        authenticated: true,
        role: 'customer',
        user: DEMO_CUSTOMER,
        customer: DEMO_CUSTOMER,
        session: {
          role: 'customer',
          userId: DEMO_CUSTOMER.customerNumber,
          username: DEMO_CUSTOMER.username,
          customerNumber: DEMO_CUSTOMER.customerNumber,
          expiresAt: Date.now() + 3600_000
        }
      });
    }

    if (url.includes('/api/sync/ticket') || url.includes('/api/sync/stream')) {
      return respondJson({ ok: false, disabled: true }, 200);
    }

    if (url.includes('/api/sync')) {
      const isService = state.portalMode === 'service';
      const authenticated = isService || state.customerRole === 'customer';
      return respondJson({
        role: isService ? 'service' : 'customer',
        authenticated,
        gv: 500,
        sv: 500,
        ov: authenticated ? state.ov : -1,
        mv: authenticated ? 1 : -1,
        cv: authenticated ? 1 : -1,
        k: 'demo-k-v5',
        settings: store.settings,
        groups: store.groups,
        ...(authenticated ? { orders: state.orders, messages: [] } : {})
      });
    }

    if (url.includes('/api/promos/validate') || url.includes('/api/promos/check')) {
      let body: any = {};
      try { body = JSON.parse(ev.request.postData || '{}'); } catch { /* ignore */ }
      const subtotal = Number(body.subtotal) || 1776;
      return respondJson({
        ok: true,
        valid: true,
        code: (body.code || 'WELCOME10').toUpperCase(),
        type: 'percent',
        value: 10,
        discountAmount: Math.round(subtotal * 0.1),
        freeDelivery: false,
        description: '10% Welcome Discount'
      });
    }

    if (url.includes('/api/orders') && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
      let parsed: any = {};
      try { parsed = JSON.parse(ev.request.postData || '{}'); } catch { /* ignore */ }
      if (state.portalMode === 'service') {
        const nextStatus = parsed.status || 'accepted';
        const targetId = parsed.id || parsed.orderId;
        state.orders = state.orders.map((o) =>
          (targetId ? o.id === targetId : o.orderNumber === 209)
            ? { ...o, status: nextStatus, acceptedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
            : o
        );
        state.ov++;
        return respondJson({ ok: true, ov: state.ov, orders: state.orders });
      }
      const incoming = Array.isArray(parsed.orders) ? parsed.orders : parsed.order ? [parsed.order] : [];
      if (incoming.length > 0) {
        const inc = incoming[0];
        const newOrd = {
          ...inc,
          id: inc.id || 'ord-v5-209',
          orderNumber: 209,
          orderToken: 'TW-209A',
          customerNumber: DEMO_CUSTOMER.customerNumber,
          customerName: DEMO_CUSTOMER.name,
          phone: DEMO_CUSTOMER.phone,
          district: DEMO_CUSTOMER.district,
          municipality: DEMO_CUSTOMER.municipality,
          wardNo: DEMO_CUSTOMER.wardNo,
          place: DEMO_CUSTOMER.place,
          status: 'pending',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        state.orders = [newOrd, ...state.orders.filter((o) => o.orderNumber !== 209)];
        state.ov++;
        return respondJson({
          ok: true,
          ov: state.ov,
          orders: state.orders,
          order: newOrd,
          assignedTokens: { [newOrd.id]: newOrd.orderToken }
        });
      }
      return respondJson({ ok: true, ov: state.ov, orders: state.orders });
    }

    if (url.includes('/api/direct-chat') || url.includes('/api/chat/messages') || url.includes('/api/chat/thread')) {
      if (method === 'POST') {
        let body: any = {};
        try { body = JSON.parse(ev.request.postData || '{}'); } catch { /* ignore */ }
        const box = body.recipient === 'owner' || body.box === 'owner' ? 'owner' : 'manager';
        const msg = { id: `dm-${Date.now()}`, sender: 'customer', text: body.text || 'When will #209 arrive?', createdAt: new Date().toISOString() };
        const reply = {
          id: `dm-rep-${Date.now() + 1}`,
          sender: box,
          text: 'Namaste Aarav! Order #209 is Out for Delivery in Kathmandu today.',
          createdAt: new Date(Date.now() + 900).toISOString()
        };
        state.directThreads[box] = [...(state.directThreads[box] || []), msg, reply];
        return respondJson({ ok: true, message: msg, messages: state.directThreads[box] });
      }
      return respondJson({
        ok: true,
        owner: state.directThreads.owner || [],
        manager: state.directThreads.manager || [],
        messages: state.directThreads.manager || [],
        unreadOwner: 0,
        unreadManager: 0
      });
    }

    if (url.includes('/api/chatbot') || url.includes('/api/chat')) {
      return respondJson({
        ok: true,
        reply: `नमस्ते! ${sampleMen.name} अहिले Rs. ${Number(sampleMen.price || 888).toLocaleString()} मा उपलब्ध छ। साइज M, L र XL रेडी स्टकमा छ!`,
        cards: [
          {
            id: sampleMen.id,
            name: sampleMen.name,
            price: Number(sampleMen.price) || 888,
            imageUrl: sampleMen.imageUrl || sampleMen.images?.[0] || '',
            category: sampleMen.category || 'men',
            sizes: sampleMen.sizes || ['M', 'L', 'XL']
          }
        ]
      });
    }

    if (url.includes('/api/feedback')) {
      if (method === 'POST') return respondJson({ ok: true });
      return respondJson({
        ok: true,
        summary: { avg: 4.9, count: 18, stars: [0, 0, 0, 2, 16] },
        canReview: false,
        reviews: [
          {
            id: 'rev-1',
            name: 'Sujan K.',
            verified: true,
            rating: 5,
            comment: 'Super fabric quality and fast Cash on Delivery in Kathmandu!',
            createdAt: new Date(Date.now() - 86400_000 * 2).toISOString()
          },
          {
            id: 'rev-2',
            name: 'Pratiksha M.',
            verified: true,
            rating: 5,
            comment: 'Exact fit from the Size & Fit Guide and neat stitching!',
            createdAt: new Date(Date.now() - 86400_000 * 4).toISOString()
          }
        ]
      });
    }

    if (url.includes('/api/customer') || url.includes('/api/customers')) {
      if (url.includes('/photo-info')) return respondJson({ ok: true, v: 0, enabled: true });
      return respondJson({
        ok: true,
        devices: [{ id: 'dev-1', label: 'Current Browser', current: true, lastSeen: new Date().toISOString() }],
        customer: DEMO_CUSTOMER
      });
    }

    if (url.includes('/api/presence')) return respondJson({ ok: true, online: 16 });

    try { await cdp.send('Fetch.continueRequest', { requestId: ev.requestId }); } catch { /* ignore */ }
  });
}

let activePreloadId: string | null = null;

async function openFreshPage(
  cdp: CDPClient,
  width: number,
  height: number,
  isMobile: boolean,
  screen: 'welcome' | 'store',
  seedOrders: any[] | null,
  pointerScript: string,
  portal: 'customer' | 'service' = 'customer'
): Promise<void> {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: isMobile ? 2 : 1,
    mobile: isMobile,
    screenWidth: width,
    screenHeight: height
  });

  if (activePreloadId) {
    try { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: activePreloadId }); } catch { /* ignore */ }
  }

  const preload = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      try {
        // Eager IntersectionObserver shim ONLY inside headless guide recorder so 100% of product & category images load immediately with zero gray placeholders!
        window.IntersectionObserver = class EagerIO {
          constructor(cb) { this._cb = cb; }
          observe(el) {
            if (!el || !this._cb) return;
            queueMicrotask(() => {
              try {
                const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { top: 0, left: 0, width: 100, height: 100, right: 100, bottom: 100 };
                this._cb([{ isIntersecting: true, intersectionRatio: 1, target: el, boundingClientRect: r, intersectionRect: r, rootBounds: null, time: performance.now() }], this);
              } catch {}
            });
          }
          unobserve() {}
          disconnect() {}
          takeRecords() { return []; }
        };
        localStorage.removeItem('np_store_theme_v1');
        localStorage.removeItem('np_theme');
        localStorage.removeItem('np_chatbot_docked');
        localStorage.setItem('np_active_portal_v1', ${JSON.stringify(portal)});
        if (${JSON.stringify(screen === 'store')}) {
          localStorage.setItem('np_screen_v1', 'store');
          if (${JSON.stringify(Array.isArray(seedOrders))}) {
            localStorage.setItem('np_store_orders_v1', ${JSON.stringify(JSON.stringify(seedOrders || []))});
          }
          if (${JSON.stringify(portal === 'service')}) {
            sessionStorage.setItem('np_session_token', 'demo-mgr-v6');
            localStorage.removeItem('np_current_customer_v1');
            localStorage.setItem('np_view_mgr_status', '"all"');
            localStorage.setItem('np_view_mgr_q', '""');
            localStorage.setItem('np_mgr_cols_v1', '2');
          } else {
            sessionStorage.setItem('np_session_token', 'demo-cust-v6');
            localStorage.setItem('np_current_customer_v1', ${JSON.stringify(JSON.stringify(DEMO_CUSTOMER))});
            localStorage.setItem('np_cols_view_v1', ${JSON.stringify(isMobile ? '2' : '4')});
            localStorage.setItem('np_cols_mobile_v1', '2');
          }
        } else {
          localStorage.removeItem('np_screen_v1');
          localStorage.removeItem('np_current_customer_v1');
          localStorage.removeItem('np_store_orders_v1');
          sessionStorage.removeItem('np_session_token');
        }
      } catch {}
    `
  });
  activePreloadId = preload?.identifier || null;

  const navUrl = `${BASE_URL}/?v6rec=${Date.now()}_${portal}_${screen}_${isMobile ? 'm' : 'd'}`;
  await cdp.send('Page.navigate', { url: navUrl });

  const readySel =
    portal === 'service'
      ? '[data-testid="mgr-orders-grid"]'
      : screen === 'store'
        ? '[data-testid="customer-product-grid"]'
        : '[data-testid="homepage-horizontal-products"]';
  for (let attempt = 0; attempt < 45; attempt++) {
    const ok = await evalJs(cdp, `Boolean(document.querySelector(${JSON.stringify(readySel)}))`);
    if (ok) break;
    await sleep(160);
  }

  // Trigger IntersectionObservers & eagerly decode all product + category images so ZERO gray placeholders ever appear!
  await evalJs(
    cdp,
    `(async () => {
      try {
        document.documentElement.classList.remove('dark');
        const h = Math.max(document.body.scrollHeight, 1800);
        for (let y = 0; y <= h; y += 380) {
          window.scrollTo(0, y);
          await new Promise(r => setTimeout(r, 45));
        }
        const imgs = Array.from(document.querySelectorAll('img'));
        for (const img of imgs) {
          try { img.loading = 'eager'; img.decoding = 'sync'; } catch {}
        }
        await Promise.race([
          Promise.all(imgs.map((img) => {
            if (img.complete && img.naturalWidth > 0) return Promise.resolve();
            return new Promise((res) => {
              const done = () => res(true);
              img.addEventListener('load', done, { once: true });
              img.addEventListener('error', done, { once: true });
            });
          })),
          new Promise(r => setTimeout(r, 2600))
        ]);
        window.scrollTo(0, 0);
      } catch {}
    })()`
  );
  await sleep(320);
  await evalJs(cdp, pointerScript);
}

async function recordSinglePass(
  cdp: CDPClient,
  scene: SceneSpecV5,
  isLast: boolean,
  mode: 'desktop' | 'mobile' | 'manager',
  pointerScript: string,
  beatRunner: (beatIdx: number, ctx: ActionCtx) => Promise<void>,
  sfxLog: SfxEvent[] | null,
  posterSave?: { path: string; ratio: number }
): Promise<void> {
  const isMobile = mode === 'mobile';
  const sceneDur = scene.endSec - scene.startSec;
  const clipDur = isLast ? sceneDur : sceneDur + XFADE_SEC;
  const maxW = isMobile ? 460 : 1280;
  const maxH = isMobile ? 996 : 720;
  const outMp4 = path.join(CLIPS_DIR, `${scene.id}_${mode}.mp4`);

  const rec = await startLiveRecording(cdp, `${scene.id}_${mode}`, maxW, maxH);
  const beatMarks: BeatMark[] = [];

  for (let b = 0; b < scene.beats.length; b++) {
    const bt = scene.beats[b];
    const relStart = bt.startSec - scene.startSec;
    const relEnd = bt.endSec - scene.startSec;
    const targetBeatMs = Math.round(Math.max(400, (relEnd - relStart) * 1000));
    const rawStartMs = Date.now();
    const rawSfxInBeat: Array<{ rawOffsetMs: number; kind: SfxKind }> = [];

    const ctx: ActionCtx = {
      cdp,
      pointerScript,
      isMobile,
      onSfx: sfxLog
        ? (kind) => rawSfxInBeat.push({ rawOffsetMs: Date.now() - rawStartMs, kind })
        : undefined
    };

    await beatRunner(b, ctx);
    const elapsedMs = Date.now() - rawStartMs;
    const padMs = Math.round(targetBeatMs * 0.9 - elapsedMs);
    if (padMs > 80) await sleep(padMs);
    const rawEndMs = Date.now();
    const rawSpan = Math.max(120, rawEndMs - rawStartMs);

    if (sfxLog) {
      for (const ev of rawSfxInBeat) {
        const ratio = Math.min(0.96, Math.max(0.02, ev.rawOffsetMs / rawSpan));
        const globalT = Number((bt.startSec + ratio * (bt.endSec - bt.startSec)).toFixed(3));
        sfxLog.push({ tSec: globalT, kind: ev.kind, sceneId: scene.id });
      }
    }

    beatMarks.push({
      id: bt.id,
      rawStartMs,
      rawEndMs: Math.max(rawStartMs + 120, rawEndMs),
      targetStartSec: relStart,
      targetEndSec: relEnd
    });
  }

  await rec.stopAndEncode(outMp4, clipDur, beatMarks, posterSave);
}

/**
 * Shared live choreography for all 7 chapters / 21 beats synced verbatim to the uploaded 2m 28s Kaanchi narration!
 */
async function executeSceneBeat(sceneIdx: number, b: number, ctx: ActionCtx): Promise<void> {
  const { cdp, isMobile } = ctx;

  // SCENE 01: HOMEPAGE, SIGN IN & REGISTER (3 beats, split)
  if (sceneIdx === 0) {
    if (b === 0) {
      // Host intro plays over live homepage (0..3s) -> gentle browse fresh arrivals -> tap Sign In
      await sleep(1600);
      const rowSel = `document.querySelector('[data-testid="homepage-horizontal-products"]')`;
      const rowRect = await evalJs(
        cdp,
        `(() => { const el = ${rowSel}; if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`
      );
      if (rowRect) {
        ctx.onSfx?.('swipe');
        await Promise.all([
          evalJs(cdp, `window.__v5SwipeGesture(${rowRect.left + rowRect.width * 0.78}, ${rowRect.top + rowRect.height * 0.52}, ${rowRect.left + rowRect.width * 0.22}, ${rowRect.top + rowRect.height * 0.52}, 620)`),
          smoothHorizScroll(cdp, rowSel, 280, 620)
        ]);
      }
      await smoothScroll(cdp, 0, 320);
      const signInBtn = `Array.from(document.querySelectorAll('button')).find(b => /sign in|login/i.test(b.textContent || ''))`;
      await findAndClick(ctx, signInBtn, 'Sign In', { pauseAfterMs: 520, scrollIntoView: false, cinemaDim: true, sfx: 'swoosh' });
    } else if (b === 1) {
      // Returning customer Sign In with Mobile/Email + 4-digit PIN
      const idInput = `document.querySelector('input[placeholder*="mobile" i], input[placeholder*="email" i]')`;
      await clearAndType(ctx, idInput, '9800001234', 'Mobile / Email', 34, true);
      const pinInput = `document.querySelector('input[type="password"], input[placeholder*="pin" i]')`;
      await clearAndType(ctx, pinInput, '1234', '4-Digit PIN', 52, true);
      await sleep(420);
    } else {
      // Create Account with name, phone, Gmail, Nepal address & PIN + Back button highlight
      const createTab = `Array.from(document.querySelectorAll('button')).find(b => /create account|register|sign up/i.test(b.textContent || ''))`;
      await findAndClick(ctx, createTab, 'Create Account', { pauseAfterMs: 420, scrollIntoView: false, cinemaDim: true, sfx: 'swoosh' });
      const nameInput = `document.querySelector('input[placeholder*="Full name" i], input[placeholder*="name" i]')`;
      await clearAndType(ctx, nameInput, 'Aarav Sharma', 'Full Name', 28);
      const modalScroll = `document.querySelector('[role="dialog"] .overflow-y-auto, .overflow-y-auto')`;
      await smoothScrollContainer(cdp, modalScroll, 320, 820);
      await sleep(580);
      await smoothScrollContainer(cdp, modalScroll, 560, 760);
      const backBtn = `Array.from(document.querySelectorAll('[role="dialog"] button, button')).find(b => /^back$/i.test((b.textContent || '').trim()) || /back|close/i.test(b.getAttribute('aria-label') || ''))`;
      await spotlightEl(ctx, backBtn, 'Back Anytime', 600, false);
      await clearSpotlight(ctx);
    }
    return;
  }

  // SCENE 02: STOREFRONT, HEADER ICONS, 1-4 GRID, SEARCH, VOICE/PHOTO, CATEGORIES & FILTERS (3 beats, split)
  if (sceneIdx === 1) {
    if (b === 0) {
      await spotlightEl(ctx, `document.querySelector('button[aria-label="Open Navigation Menu"]')`, 'Menu', 420, false);
      await spotlightEl(ctx, `document.querySelector('[data-testid="cust-header-message-box-btn"]')`, 'Message Box', 420, false);
      await spotlightEl(ctx, `document.querySelector('[data-testid="header-cart-button"]')`, 'Orders Bag', 420, false);
      await spotlightEl(ctx, `document.querySelector('button[aria-label="Customer Profile"]')`, 'Account', 420, false);
      await findAndClick(ctx, `document.querySelector('[data-testid="cust-cols-btn-3"]')`, '3-Col Grid', { pauseAfterMs: 440, scrollIntoView: false });
      await findAndClick(ctx, `document.querySelector('[data-testid="cust-cols-btn-4"]')`, '4-Col Grid', { pauseAfterMs: 440, scrollIntoView: false });
      await findAndClick(ctx, `document.querySelector('[data-testid="cust-cols-btn-2"]')`, '2-Col Grid', { pauseAfterMs: 380, scrollIntoView: false });
    } else if (b === 1) {
      await smoothScroll(cdp, 0, 300);
      const searchInput = `document.querySelector('input[placeholder*="Search" i]')`;
      await clearAndType(ctx, searchInput, 'shirt', 'Search by Name', 45, true);
      await sleep(420);
      const voiceBtn = `document.querySelector('button[aria-label*="voice" i], button[title*="voice" i]')`;
      await spotlightEl(ctx, voiceBtn, 'Voice Search', 620, true);
      const photoBtn = `document.querySelector('button[aria-label*="photo" i], button[aria-label*="image" i], button[title*="photo" i]')`;
      await spotlightEl(ctx, photoBtn, 'Photo Search', 620, true);
      const clearBtn = `document.querySelector('button[aria-label*="Clear" i]')`;
      await findAndClick(ctx, clearBtn, 'Clear', { pauseAfterMs: 300, scrollIntoView: false });
    } else {
      const menCat = `Array.from(document.querySelectorAll('button')).find(b => /^men$/i.test((b.textContent || '').trim()))`;
      await findAndClick(ctx, menCat, 'Swipe Categories', { pauseAfterMs: 460, scrollIntoView: true, sfx: 'swipe' });
      const allCat = `Array.from(document.querySelectorAll('button')).find(b => /^all$/i.test((b.textContent || '').trim()))`;
      await findAndClick(ctx, allCat, 'All Items', { pauseAfterMs: 340, scrollIntoView: false });
      const filterBtn = `Array.from(document.querySelectorAll('button')).find(b => /filter/i.test(b.textContent || '') || /filter/i.test(b.getAttribute('aria-label') || ''))`;
      await findAndClick(ctx, filterBtn, 'Price, Size & Sale Filters', { pauseAfterMs: 850, scrollIntoView: false, cinemaDim: true, sfx: 'swoosh' });
      await sleep(550);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
      await sleep(220);
    }
    return;
  }

  // SCENE 03: FULL VIEW, FABRIC ZOOM, SIZE GUIDE & REVIEWS, HEART WISHLIST & BACK (3 beats, split)
  if (sceneIdx === 2) {
    const targetCardImg = `Array.from(document.querySelectorAll('[data-testid="customer-product-grid"] [data-product-card-id]')).find(c => /multi venus/i.test(c.textContent || ''))?.querySelector('img') || document.querySelector('[data-testid="customer-product-grid"] img')`;
    const modalScroll = `document.querySelector('[data-testid="product-full-view-modal"] .overflow-y-auto') || document.querySelector('[data-testid="product-full-view-modal"]')`;

    if (b === 0) {
      await pressAndHoldCard(ctx, targetCardImg, 'Full View · All Angles');
      const nextAngle = `document.querySelector('[data-testid="product-full-view-modal"] button[aria-label="Next photo"]') || document.querySelector('[data-testid="full-view-all-angles"] button:nth-child(2)')`;
      await findAndClick(ctx, nextAngle, 'Next Angle', { pauseAfterMs: 420, scrollIntoView: false, sfx: 'swipe' });
      const prevAngle = `document.querySelector('[data-testid="product-full-view-modal"] button[aria-label="Previous photo"]') || document.querySelector('[data-testid="full-view-all-angles"] button:nth-child(1)')`;
      await findAndClick(ctx, prevAngle, 'Clear Price & Angle', { pauseAfterMs: 320, scrollIntoView: false, sfx: 'swipe' });
    } else if (b === 1) {
      const zoomIn = `document.querySelector('[data-testid="product-full-view-modal"] button[aria-label="Zoom in"]')`;
      await findAndClick(ctx, zoomIn, 'Zoom In Fabric Quality', { pauseAfterMs: 450, scrollIntoView: false, cinemaDim: true });
      await findAndClick(ctx, zoomIn, 'Closer Stitching', { pauseAfterMs: 450, scrollIntoView: false });
      const resetZoom = `document.querySelector('[data-testid="product-full-view-modal"] button[aria-label="Reset zoom"]')`;
      await findAndClick(ctx, resetZoom, 'Reset Zoom', { pauseAfterMs: 280, scrollIntoView: false });
      await smoothScrollContainer(cdp, modalScroll, isMobile ? 640 : 340, 720);
      const sizeGuideBtn = `Array.from(document.querySelectorAll('[data-testid="product-full-view-modal"] button, [data-testid="product-full-view-modal"] h3')).find(el => /size.*fit|size chart|measurements/i.test(el.textContent || ''))`;
      await spotlightEl(ctx, sizeGuideBtn, 'Size & Fit Guide + Reviews', 780, true, true);
      await smoothScrollContainer(cdp, modalScroll, isMobile ? 960 : 580, 680);
      await clearSpotlight(ctx);
    } else {
      await smoothScrollContainer(cdp, modalScroll, 0, 520);
      const favBtn = `document.querySelector('[data-testid="full-view-fav-btn"]')`;
      await findAndClick(ctx, favBtn, 'Save to Favourites', { pauseAfterMs: 650, scrollIntoView: false, cinemaDim: true, sfx: 'heart', sparkle: true });
      const backBtn = `document.querySelector('[data-testid="full-view-back-btn"]') || document.querySelector('[data-testid="full-view-close-btn"]')`;
      await findAndClick(ctx, backBtn, 'Back to Store', { pauseAfterMs: 560, scrollIntoView: false, cinemaDim: true, sfx: 'swoosh' });
    }
    return;
  }

  // SCENE 04: CUSTOMER PLACES LIVE ORDER (3 beats, mobile_spotlight)
  if (sceneIdx === 3) {
    if (b === 0) {
      const exactOrderBtn = `Array.from((Array.from(document.querySelectorAll('[data-testid="customer-product-grid"] [data-product-card-id]')).find(c => /multi venus/i.test(c.textContent || '')) || document).querySelectorAll('button')).find(b => /order/i.test(b.textContent || '') && !b.disabled)`;
      await findAndClick(ctx, exactOrderBtn, 'Order Now', { pauseAfterMs: 560, scrollIntoView: true, cinemaDim: true, sfx: 'swoosh' });
      const sizeBtn = `Array.from(document.querySelectorAll('[aria-label="Select your size"] button')).find(b => /^L$/i.test((b.textContent || '').trim())) || document.querySelector('[aria-label="Select your size"] button')`;
      await findAndClick(ctx, sizeBtn, 'Pick Size L', { pauseAfterMs: 380, scrollIntoView: false, cinemaDim: true });
      const incBtn = `document.querySelector('button[aria-label="Increase quantity"]')`;
      await findAndClick(ctx, incBtn, 'Stock-Verified Qty', { pauseAfterMs: 420, scrollIntoView: false });
    } else if (b === 1) {
      const promoToggle = `document.querySelector('[data-testid="checkout-promo-toggle"]')`;
      await findAndClick(ctx, promoToggle, 'Promo Code', { pauseAfterMs: 320, scrollIntoView: true, cinemaDim: true });
      const promoInput = `document.querySelector('[data-testid="checkout-promo-input"]')`;
      await clearAndType(ctx, promoInput, 'WELCOME10', 'WELCOME10', 38, true);
      const promoApply = `document.querySelector('[data-testid="checkout-promo-apply"]')`;
      await findAndClick(ctx, promoApply, 'Instant Discount!', { pauseAfterMs: 650, scrollIntoView: false, cinemaDim: true, sfx: 'heart', sparkle: true });
      await spotlightEl(ctx, `document.querySelector('[data-testid="checkout-address-preview"]')`, 'Saved Nepal Address & Total', 900, true, true);
      await clearSpotlight(ctx);
    } else {
      await spotlightEl(ctx, `document.querySelector('[data-testid="checkout-cod-total"]')`, 'Cash on Delivery Total', 620, true, true);
      const confirmBtn = `document.querySelector('[data-testid="confirm-order-btn"]')`;
      await findAndClick(ctx, confirmBtn, 'Confirm Order #209', { pauseAfterMs: 1200, scrollIntoView: false, cinemaDim: true, sfx: 'order_chime', sparkle: true });
      await sleep(900);
    }
    return;
  }

  // SCENE 05: SOLO MANAGER VIEWS & CONFIRMS ORDER #209 (3 beats, manager_spotlight)
  if (sceneIdx === 4) {
    const orderCardFinder = `Array.from(document.querySelectorAll('[data-testid^="mgr-batch-card-"]')).find(el => /#?209|Aarav/i.test(el.textContent || '')) || document.querySelector('[data-testid="mgr-batch-card-0"]')`;
    if (b === 0) {
      await spotlightEl(ctx, orderCardFinder, 'Live Incoming Order #209', 1100, true, false);
      await clearSpotlight(ctx);
    } else if (b === 1) {
      await findAndClick(ctx, orderCardFinder, 'Inspect Item, Size & Address', { pauseAfterMs: 680, scrollIntoView: true, cinemaDim: true, sfx: 'swoosh' });
      await spotlightEl(ctx, `document.querySelector('[data-testid="mgr-order-total"]')`, 'Verified Item & COD Total', 820, true, true);
      await clearSpotlight(ctx);
    } else {
      const acceptBtn = `Array.from(document.querySelectorAll('button')).find(b => /^accept(\\s+all\\s*\\(\\d+\\))?$/i.test((b.textContent || '').trim()) && b.offsetParent !== null)`;
      await findAndClick(ctx, acceptBtn, 'Accept Order #209', { pauseAfterMs: 520, scrollIntoView: true, cinemaDim: true, sfx: 'tap' });
      const confirmAcceptBtn = `Array.from(document.querySelectorAll('[role="dialog"][aria-label="Confirm"] button')).find(b => /yes, accept/i.test((b.textContent || '').trim()))`;
      await findAndClick(ctx, confirmAcceptBtn, 'Order Accepted · Live Update!', { pauseAfterMs: 950, scrollIntoView: false, cinemaDim: true, sfx: 'heart', sparkle: true });
      await sleep(600);
    }
    return;
  }

  // SCENE 06: BAG LIVE ACCEPTED STATUS + REVIEWS, BLUE MESSAGE BOX & ASK AI SWIPE HIDE (3 beats, split)
  if (sceneIdx === 5) {
    if (b === 0) {
      const bagBtn = `document.querySelector('[data-testid="header-cart-button"]')`;
      await findAndClick(ctx, bagBtn, 'Orders Bag · #209 Accepted!', { pauseAfterMs: 720, scrollIntoView: false, cinemaDim: true, sfx: 'swoosh' });
      const progBar = `document.querySelector('[aria-label="My Bag and Orders"] [role="progressbar"], [aria-label="My Bag and Orders"] .rounded-full')`;
      await spotlightEl(ctx, progBar, 'Order #209 Live Accepted', 850, false);
      const doneTab = `Array.from(document.querySelectorAll('[aria-label="My Bag and Orders"] button')).find(b => /completed|delivered/i.test(b.textContent || ''))`;
      await findAndClick(ctx, doneTab, 'Delivered Orders', { pauseAfterMs: 480, scrollIntoView: false, sfx: 'tap' });
      const rateBtn = `document.querySelector('[data-testid="order-item-rate"]')`;
      await spotlightEl(ctx, rateBtn, 'Leave Star Review', 720, true, true);
      await clearSpotlight(ctx);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
      await sleep(260);
    } else if (b === 1) {
      const msgBtn = `document.querySelector('[data-testid="cust-header-message-box-btn"]')`;
      await findAndClick(ctx, msgBtn, 'Blue Message Box', { pauseAfterMs: 520, scrollIntoView: false, cinemaDim: true, sfx: 'swoosh' });
      const mgrTab = `document.querySelector('[data-testid="customer-chat-profile-manager"]')`;
      await findAndClick(ctx, mgrTab, 'Manager / Owner Chat', { pauseAfterMs: 360, scrollIntoView: false });
      const dmInput = `document.querySelector('[data-testid="customer-chat-input"]')`;
      await clearAndType(ctx, dmInput, 'When will #209 arrive?', 'Live Direct Chat', 26);
      const dmSend = `document.querySelector('[data-testid="customer-chat-send"]')`;
      await findAndClick(ctx, dmSend, 'Instant Reply', { pauseAfterMs: 720, scrollIntoView: false, sfx: 'tap' });
      const closeDm = `document.querySelector('button[aria-label="Close message box"]')`;
      await findAndClick(ctx, closeDm, '', { pauseAfterMs: 260, scrollIntoView: false });
    } else {
      const aiBar = `document.querySelector('button[aria-label*="AI shopping assistant"]') || document.querySelector('[data-testid="chatbot-floating-bar"]')`;
      await findAndClick(ctx, aiBar, 'Ask AI (Nepali / EN)', { pauseAfterMs: 520, scrollIntoView: false, cinemaDim: true, sfx: 'swoosh' });
      const aiInput = `document.querySelector('[aria-label="AI shopping assistant"] input, [aria-label="AI shopping assistant"] textarea')`;
      await clearAndType(ctx, aiInput, 'Best shirt under Rs 1500?', 'Ask AI', 24);
      const aiSend = `document.querySelector('[aria-label="AI shopping assistant"] button[aria-label="Send message"]')`;
      await findAndClick(ctx, aiSend, 'Smart Picks', { pauseAfterMs: 780, scrollIntoView: false });
      const minAi = `document.querySelector('button[aria-label="Minimize chat"]')`;
      await findAndClick(ctx, minAi, '', { pauseAfterMs: 300, scrollIntoView: false });
      const barRect = await evalJs(
        cdp,
        `(() => { const el = document.querySelector('[data-testid="chatbot-floating-bar"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`
      );
      if (barRect) {
        await evalJs(cdp, `window.__v5Spotlight(${JSON.stringify(barRect)}, 'Swipe Right to Hide AI', true)`);
        await sleep(300);
        const sx = barRect.left + barRect.width * 0.32;
        const sy = barRect.top + barRect.height / 2;
        ctx.onSfx?.('swipe');
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', clickCount: 1 });
        await Promise.all([
          evalJs(cdp, `window.__v5SwipeGesture(${sx}, ${sy}, ${sx + 150}, ${sy}, 520)`),
          (async () => {
            for (let step = 1; step <= 10; step++) {
              await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx + step * 15, y: sy, buttons: 1 });
              await sleep(42);
            }
          })()
        ]);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sx + 150, y: sy, button: 'left', clickCount: 1 });
        await clearSpotlight(ctx);
        await sleep(420);
      }
    }
    return;
  }

  // SCENE 07: ACCOUNT PROFILE, SLIDE MENU, DARK/LIGHT MODE & OUTRO (3 beats, split)
  if (sceneIdx === 6) {
    if (b === 0) {
      const acctBtn = `document.querySelector('button[aria-label="Customer Profile"]')`;
      await findAndClick(ctx, acctBtn, 'Account Profile', { pauseAfterMs: 520, scrollIntoView: false, cinemaDim: true, sfx: 'swoosh' });
      const editTab = `Array.from(document.querySelectorAll('[aria-label="Profile sections"] button, button')).find(b => /^edit(\\s+details)?$/i.test((b.textContent || '').trim()))`;
      await findAndClick(ctx, editTab, 'Edit Address', { pauseAfterMs: 520, scrollIntoView: false });
      const secTab = `Array.from(document.querySelectorAll('[aria-label="Profile sections"] button, button')).find(b => /^security$/i.test((b.textContent || '').trim()))`;
      await findAndClick(ctx, secTab, 'PIN Security', { pauseAfterMs: 580, scrollIntoView: false });
      const closeProf = `document.querySelector('button[aria-label="Close Profile"]')`;
      await findAndClick(ctx, closeProf, '', { pauseAfterMs: 260, scrollIntoView: false });
    } else if (b === 1) {
      const menuBtn = `document.querySelector('button[aria-label="Open Navigation Menu"]')`;
      await findAndClick(ctx, menuBtn, 'Slide Menu', { pauseAfterMs: 500, scrollIntoView: false, cinemaDim: true, sfx: 'swoosh' });
      const favItem = `Array.from(document.querySelectorAll('[aria-label="Navigation Drawer"] button, aside button')).find(b => /favourites/i.test(b.textContent || ''))`;
      await spotlightEl(ctx, favItem, 'Favourites & Shop Address', 460, false);
      const policyBtn = `Array.from(document.querySelectorAll('[aria-label="Navigation Drawer"] button, aside button')).find(b => /policies|delivery & returns/i.test(b.textContent || ''))`;
      await findAndClick(ctx, policyBtn, 'Store Policies', { pauseAfterMs: 520, scrollIntoView: true });
      const backMenu = `Array.from(document.querySelectorAll('[aria-label="Navigation Drawer"] button, aside button')).find(b => /back to menu/i.test(b.textContent || ''))`;
      await findAndClick(ctx, backMenu, 'Back to Menu', { pauseAfterMs: 400, scrollIntoView: false });
      const reportBtn = `Array.from(document.querySelectorAll('[aria-label="Navigation Drawer"] button, aside button')).find(b => /report a problem/i.test(b.textContent || ''))`;
      await spotlightEl(ctx, reportBtn, 'Report a Problem', 460, false, true);
      await clearSpotlight(ctx);
    } else {
      const darkBtn = `document.querySelector('button[aria-label="Switch to dark mode"]') || Array.from(document.querySelectorAll('[aria-label="Navigation Drawer"] button')).find(b => /^dark$/i.test((b.textContent || '').trim()))`;
      await findAndClick(ctx, darkBtn, 'Dark Mode', { pauseAfterMs: 720, scrollIntoView: true, cinemaDim: false });
      const lightBtn = `document.querySelector('button[aria-label="Switch to light mode"]') || Array.from(document.querySelectorAll('[aria-label="Navigation Drawer"] button')).find(b => /^light$/i.test((b.textContent || '').trim()))`;
      await findAndClick(ctx, lightBtn, 'Light Mode', { pauseAfterMs: 460, scrollIntoView: false });
      const closeMenu = `document.querySelector('button[aria-label="Close Menu"]')`;
      await findAndClick(ctx, closeMenu, '', { pauseAfterMs: 260, scrollIntoView: false });
      await evalJs(cdp, `window.__v5HideHand && window.__v5HideHand()`);
      await smoothScroll(cdp, 180, 750);
    }
  }
}

function buildManagerOrders(store: SanitizedStore): any[] {
  const first = pickMenProduct(store);
  const allItems = store.groups.flatMap((g) => g.items || []).filter((i) => i && !i.isOutOfStock);
  const second = allItems.find((i) => i.id !== first.id) || first;
  const now = Date.now();
  const fee = Number(store.settings.deliveryFee) || 100;
  return [
    {
      id: 'ord-v5-209',
      orderNumber: 209,
      orderToken: 'TW-209A',
      customerNumber: DEMO_CUSTOMER.customerNumber,
      customerName: DEMO_CUSTOMER.name,
      phone: DEMO_CUSTOMER.phone,
      district: DEMO_CUSTOMER.district,
      municipality: DEMO_CUSTOMER.municipality,
      wardNo: DEMO_CUSTOMER.wardNo,
      place: DEMO_CUSTOMER.place,
      status: 'pending',
      createdAt: new Date(now - 90_000).toISOString(),
      updatedAt: new Date(now - 90_000).toISOString(),
      subtotalPrice: (Number(first.price) || 888) * 2,
      totalPrice: Math.round((Number(first.price) || 888) * 2 * 0.9),
      deliveryCharge: fee,
      items: [
        {
          productId: first.id,
          name: first.name,
          imageUrl: first.imageUrl || first.images?.[0] || '',
          price: Number(first.price) || 888,
          quantity: 2,
          selectedSize: 'L',
          category: first.category || 'men',
          token: 'TW-209A'
        }
      ]
    },
    {
      id: 'ord-v5-208',
      orderNumber: 208,
      orderToken: 'TW-208C',
      customerNumber: 'NP-905112',
      customerName: 'Sita Gurung',
      phone: '9800005678',
      district: 'Lalitpur',
      municipality: 'Lalitpur Metropolitan City',
      wardNo: '3',
      place: 'Jawalakhel',
      status: 'pending',
      createdAt: new Date(now - 18 * 60_000).toISOString(),
      updatedAt: new Date(now - 18 * 60_000).toISOString(),
      subtotalPrice: Number(second.price) || 1450,
      totalPrice: Number(second.price) || 1450,
      deliveryCharge: fee,
      items: [
        {
          productId: second.id,
          name: second.name,
          imageUrl: second.imageUrl || second.images?.[0] || '',
          price: Number(second.price) || 1450,
          quantity: 1,
          selectedSize: 'M',
          category: second.category || 'accessories',
          token: 'TW-208C'
        }
      ]
    }
  ];
}

async function run(): Promise<void> {
  fs.mkdirSync(CLIPS_DIR, { recursive: true });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const pointerUri =
    'data:image/png;base64,' + fs.readFileSync(path.join(ASSETS_DIR, 'pointer_hand_dom.png')).toString('base64');
  const swipeUri =
    'data:image/png;base64,' + fs.readFileSync(path.join(ASSETS_DIR, 'swipe_hand_dom.png')).toString('base64');
  const deskPointerScript = buildMotionPointerScript(pointerUri, swipeUri, false);
  const mobPointerScript = buildMotionPointerScript(pointerUri, swipeUri, true);

  const store = await loadEnrichedDemoStore();
  const state: MockState = {
    customerRole: 'guest',
    portalMode: 'customer',
    orders: buildDemoOrders(store, false),
    ov: 500,
    directThreads: {
      owner: [
        {
          id: 'dm-init-o',
          sender: 'owner',
          text: 'Namaste Aarav! Welcome to Trend Ware Nepal. Message us anytime!',
          createdAt: new Date(Date.now() - 3600_000 * 5).toISOString()
        }
      ],
      manager: [
        {
          id: 'dm-init-m',
          sender: 'manager',
          text: 'Hello Aarav! Order #209 is Accepted and getting ready for delivery.',
          createdAt: new Date(Date.now() - 3600_000).toISOString()
        }
      ]
    }
  };

  const profileDir = path.join(TMP_ROOT, `chrome_prof_${Date.now()}`);
  fs.mkdirSync(profileDir, { recursive: true });
  const chrome: ChildProcess = spawn(
    CHROME_BIN,
    [
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${profileDir}`,
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--window-size=1280,900',
      'about:blank'
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  let cdp: CDPClient | null = null;
  const sfxLog: SfxEvent[] = [];

  const fromArg = process.argv.find((a) => a.startsWith('--from='));
  const toArg = process.argv.find((a) => a.startsWith('--to='));
  const startScene = fromArg ? Math.max(0, Number(fromArg.split('=')[1])) : 0;
  const endScene = toArg ? Math.min(SCENES_V5.length - 1, Number(toArg.split('=')[1])) : SCENES_V5.length - 1;

  try {
    const wsUrl = await waitForChrome(CDP_PORT);
    cdp = await connectCDP(wsUrl);
    await attachApiIntercept(cdp, store, state);

    for (let i = startScene; i <= endScene; i++) {
      const scene = SCENES_V5[i];
      const isLast = i === SCENES_V5.length - 1;
      const isGuest = i === 0;
      const isManager = scene.layout === 'manager_spotlight';
      const includeOrders209 = i >= 5;
      const sceneSfx: SfxEvent[] = [];

      state.portalMode = isManager ? 'service' : 'customer';
      state.customerRole = isGuest ? 'guest' : 'customer';
      state.orders = isManager ? buildManagerOrders(store) : buildDemoOrders(store, includeOrders209);
      state.ov++;

      console.log(`\n[v5-rec] === Scene ${scene.chapterIndex}: ${scene.id} (${scene.layout}) ===`);

      if (isManager) {
        // Solo Full-Width Manager Orders Hub pass (1280x720 desktop)
        await openFreshPage(cdp, 1280, 720, false, 'store', state.orders, deskPointerScript, 'service');
        await recordSinglePass(
          cdp,
          scene,
          isLast,
          'manager',
          deskPointerScript,
          (b, ctx) => executeSceneBeat(i, b, ctx),
          sceneSfx
        );
      } else {
        // Mobile pass FIRST (records exact SFX log for customer scenes!)
        await openFreshPage(
          cdp,
          390,
          844,
          true,
          isGuest ? 'welcome' : 'store',
          isGuest ? null : state.orders,
          mobPointerScript,
          'customer'
        );
        await recordSinglePass(
          cdp,
          scene,
          isLast,
          'mobile',
          mobPointerScript,
          (b, ctx) => executeSceneBeat(i, b, ctx),
          sceneSfx,
          i === 1 ? { path: path.join(SHOTS_DIR, 'poster_mobile.jpg'), ratio: 0.16 } : undefined
        );

        // Desktop pass for 'split' scenes
        if (scene.layout === 'split') {
          state.orders = buildDemoOrders(store, includeOrders209);
          state.ov++;
          await openFreshPage(
            cdp,
            1280,
            720,
            false,
            isGuest ? 'welcome' : 'store',
            isGuest ? null : state.orders,
            deskPointerScript,
            'customer'
          );
          await recordSinglePass(
            cdp,
            scene,
            isLast,
            'desktop',
            deskPointerScript,
            (b, ctx) => executeSceneBeat(i, b, ctx),
            null,
            i === 1 ? { path: path.join(SHOTS_DIR, 'poster_desktop.jpg'), ratio: 0.16 } : undefined
          );
        }
      }

      fs.writeFileSync(path.join(TMP_ROOT, `sfx_${scene.id}.json`), JSON.stringify(sceneSfx, null, 2), 'utf8');
      sfxLog.push(...sceneSfx);
    }

    // Merge all recorded scene SFX files into master sfx_events.json
    const allSfx: SfxEvent[] = [];
    for (const sc of SCENES_V5) {
      const p = path.join(TMP_ROOT, `sfx_${sc.id}.json`);
      if (fs.existsSync(p)) {
        allSfx.push(...JSON.parse(fs.readFileSync(p, 'utf8')));
      }
    }
    allSfx.sort((a, b) => a.tSec - b.tSec);
    fs.writeFileSync(path.join(TMP_ROOT, 'sfx_events.json'), JSON.stringify(allSfx, null, 2), 'utf8');
    console.log(`\n[v5-rec] Batch [${startScene}..${endScene}] complete! Total merged SFX events: ${allSfx.length}`);
  } finally {
    cdp?.close();
    try { chrome.kill('SIGKILL'); } catch { /* ignore */ }
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

run().catch((err) => {
  console.error('[v5-rec] Fatal error:', err);
  process.exit(1);
});
