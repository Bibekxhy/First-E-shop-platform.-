/**
 * Synchronized Dual-Browser Live Recorder for the Owner Hub Guide Video.
 *
 * Launches TWO headless Chromium instances simultaneously against http://localhost:3000:
 *   - LEFT  (Desktop 1280x720): Owner Hub (login + all owner tools)
 *   - RIGHT (Mobile  390x844):  Live Customer Storefront (reflects every owner edit in real time!)
 *
 * Both browsers share a single in-memory sanitized store snapshot (zero real PII, zero DB mutation).
 * Whenever the left desktop Owner Hub mutates settings, catalog groups, or orders, the shared store
 * pushes an instant SSE event to the right mobile browser so React updates live on camera!
 *
 * Usage:
 *   npx tsx scripts/guide/record_owner_live.ts --only 01_owner_login,02_dashboard_metrics
 *   npx tsx scripts/guide/record_owner_live.ts --force
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { OWNER_GUIDE_SCENES } from './owner_storyboard.ts';
import type { SceneAudioTimeline } from './owner_tts.ts';

const CHROME_BIN =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const BASE_URL = 'http://localhost:3000';
const DESKTOP_CDP_PORT = 9241;
const MOBILE_CDP_PORT = 9242;
const TMP_ROOT = path.resolve(process.cwd(), '.owner_guide_tmp');
const CLIPS_DIR = path.join(TMP_ROOT, 'clips');
const SHOTS_DIR = path.join(TMP_ROOT, 'shots');
const AUDIO_DIR = path.join(TMP_ROOT, 'audio');
const FPS = 30;
const LEAD_SILENCE = 0.3;
const TAIL_SILENCE = 0.45;
const FADE_SEC = 0.35;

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
  createdAt: new Date(Date.now() - 86400_000 * 6).toISOString()
};

const DEMO_OWNER = {
  ownerId: 'owner-demo',
  shopName: 'Trend Ware Nepal',
  email: 'owner.demo@example.com',
  phone: '9800000001'
};

const DEMO_ACTIVE_USERS = [
  {
    customerNumber: 'NP-804215',
    name: 'Aarav Sharma',
    phone: '9800001234',
    email: 'aarav.demo@example.com',
    district: 'Kathmandu',
    municipality: 'Kathmandu Metropolitan City',
    wardNo: '10',
    place: 'New Baneshwor',
    lastActiveAt: Date.now() - 25_000,
    online: true,
    blacklisted: false
  },
  {
    customerNumber: 'NP-804219',
    name: 'Sita Gurung',
    phone: '9800005678',
    email: 'sita.demo@example.com',
    district: 'Kaski',
    municipality: 'Pokhara Metropolitan City',
    wardNo: '6',
    place: 'Lakeside',
    lastActiveAt: Date.now() - 180_000,
    online: true,
    blacklisted: false
  },
  {
    customerNumber: 'NP-804224',
    name: 'Bikash Thapa',
    phone: '9800009012',
    email: 'bikash.demo@example.com',
    district: 'Lalitpur',
    municipality: 'Lalitpur Metropolitan City',
    wardNo: '3',
    place: 'Jhamsikhel',
    lastActiveAt: Date.now() - 900_000,
    online: false,
    blacklisted: false
  }
];

interface SharedLiveStore {
  groups: any[];
  settings: Record<string, any>;
  orders: any[];
  promos: any[];
  salesLedger: any[];
  gv: number;
  sv: number;
  ov: number;
  desktopRole: 'guest' | 'owner';
}

function loadBaseStore(): { groups: any[]; settings: Record<string, any> } {
  const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'data/store.json'), 'utf8'));
  const s = raw.settings || {};
  const safeSettings: Record<string, any> = {
    shopName: s.shopName || 'Trend Ware Nepal',
    shopNameColor: s.shopNameColor,
    logoUrl: s.logoUrl,
    curvedTitle: s.curvedTitle,
    location: s.location || 'Kathmandu, Nepal',
    tagline: s.tagline || '',
    shopAddress: s.shopAddress || 'New Road, Kathmandu, Nepal',
    deliveryFee: Number(s.deliveryFee) || Number(s.deliveryCharge) || 150,
    deliveryCharge: Number(s.deliveryCharge) || Number(s.deliveryFee) || 150,
    freeDeliveryAbove: s.freeDeliveryAbove,
    deliveryInfo: s.deliveryInfo || 'Fast Cash on Delivery across 77 districts of Nepal.',
    returnPolicy: s.returnPolicy || 'Easy size exchange within 3 days of delivery.',
    privacyNotice: s.privacyNotice || 'Your contact and delivery details are used solely to deliver your order.',
    homeTheme: s.homeTheme || 'desert',
    theme: 'light',
    pageDecor: s.pageDecor,
    hideChatbot: false,
    categories: s.categories,
    categoryTree: s.categoryTree,
    customCategories: s.customCategories,
    removedCategoryIds: s.removedCategoryIds,
    categorySale: s.categorySale || {
      active: false,
      allCategories: false,
      discountPercent: 20,
      categoryIds: [],
      timerValue: 0,
      timerUnit: 'days'
    },
    isDiscountActive: Boolean(s.isDiscountActive),
    discountPercent: Number(s.discountPercent) || 0,
    cardBgColor: s.cardBgColor,
    cardOrderButtonColor: s.cardOrderButtonColor,
    cardOrderButtonText: s.cardOrderButtonText,
    cardPriceColor: s.cardPriceColor,
    cardTextColor: s.cardTextColor,
    whatsappNumber: ''
  };
  return {
    groups: JSON.parse(JSON.stringify(Array.isArray(raw.groups) ? raw.groups : [])),
    settings: safeSettings
  };
}

function createSharedStore(desktopRole: 'guest' | 'owner' = 'owner'): SharedLiveStore {
  const base = loadBaseStore();
  const getItemImg = (it: any): string =>
    (typeof it?.imageUrl === 'string' && it.imageUrl.trim()) ||
    (typeof it?.image === 'string' && it.image.trim()) ||
    (Array.isArray(it?.images) && typeof it.images[0] === 'string' && it.images[0].trim()) ||
    '';
  const sampleItem =
    base.groups.flatMap((g: any) => g.items || []).find((it: any) => String(it.name || '').toLowerCase().includes('multi venus')) ||
    base.groups[0]?.items?.[0] ||
    { id: 'demo-item-1', name: 'Multi Venus shirts', price: 2000, imageUrl: '', images: [] };
  const sampleImg = getItemImg(sampleItem);
  const now = Date.now();
  const unitPrice = Number(sampleItem.price) || 2000;
  const demoOrders = [
    {
      id: 'TW-DEMO-201',
      orderNumber: 201,
      orderToken: 'TW-201',
      customerNumber: DEMO_CUSTOMER.customerNumber,
      customerName: DEMO_CUSTOMER.name,
      phone: DEMO_CUSTOMER.phone,
      district: DEMO_CUSTOMER.district,
      municipality: DEMO_CUSTOMER.municipality,
      wardNo: DEMO_CUSTOMER.wardNo,
      place: DEMO_CUSTOMER.place,
      items: [
        {
          productId: String(sampleItem.id || 'demo-item-1'),
          name: String(sampleItem.name || 'Multi Venus shirts'),
          imageUrl: sampleImg,
          price: unitPrice,
          quantity: 1,
          selectedSize: 'L',
          category: sampleItem.category || 'men',
          token: 'TW201A'
        }
      ],
      subtotalPrice: unitPrice,
      totalPrice: unitPrice,
      deliveryCharge: 150,
      status: 'pending',
      createdAt: new Date(now - 10 * 60_000).toISOString(),
      updatedAt: new Date(now - 10 * 60_000).toISOString()
    },
    {
      id: 'TW-DEMO-198',
      orderNumber: 198,
      orderToken: 'TW-198',
      customerNumber: 'NP-804219',
      customerName: 'Sita Gurung',
      phone: '9800005678',
      district: 'Kaski',
      municipality: 'Pokhara Metropolitan City',
      wardNo: '6',
      place: 'Lakeside',
      items: [
        {
          productId: String(sampleItem.id || 'demo-item-1'),
          name: String(sampleItem.name || 'Multi Venus shirts'),
          imageUrl: sampleImg,
          price: unitPrice,
          quantity: 2,
          selectedSize: 'M',
          category: sampleItem.category || 'men',
          token: 'TW198A'
        }
      ],
      subtotalPrice: unitPrice * 2,
      totalPrice: unitPrice * 2,
      deliveryCharge: 150,
      status: 'completed',
      createdAt: new Date(now - 3 * 3600_000).toISOString(),
      acceptedAt: new Date(now - 2.5 * 3600_000).toISOString(),
      deliveredAt: new Date(now - 3600_000).toISOString(),
      completedAt: new Date(now - 3600_000).toISOString(),
      updatedAt: new Date(now - 3600_000).toISOString()
    }
  ];

  const demoPromos = [
    {
      id: 'promo-welcome10',
      code: 'WELCOME10',
      description: 'First-order shopper discount',
      type: 'percent',
      value: 10,
      minOrderAmount: 1000,
      allowWithSale: true,
      onePerCustomer: false,
      maxUses: 100,
      usedCount: 14,
      active: true,
      showInAssistant: true,
      createdAt: new Date(now - 86400_000 * 10).toISOString()
    },
    {
      id: 'promo-freedel',
      code: 'FREESHIP',
      description: 'Free delivery across Nepal',
      type: 'free_delivery',
      value: 0,
      minOrderAmount: 2500,
      allowWithSale: true,
      onePerCustomer: false,
      maxUses: 50,
      usedCount: 8,
      active: true,
      showInAssistant: true,
      createdAt: new Date(now - 86400_000 * 4).toISOString()
    }
  ];

  return {
    groups: base.groups,
    settings: base.settings,
    orders: demoOrders,
    promos: demoPromos,
    salesLedger: [
      {
        id: 'sl-1',
        orderId: 'TW-DEMO-198',
        itemId: sampleItem.id,
        itemName: sampleItem.name,
        categoryId: base.groups[0]?.category || 'men',
        quantity: 2,
        amount: 4150,
        at: now - 3600_000
      },
      {
        id: 'sl-2',
        orderId: 'TW-DEMO-190',
        itemId: sampleItem.id,
        itemName: 'Dhaka Festive Set',
        categoryId: 'bundles',
        quantity: 1,
        amount: 3450,
        at: now - 86400_000 * 2
      }
    ],
    gv: 100,
    sv: 100,
    ov: 100,
    desktopRole
  };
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
    await sleep(250);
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

// Injected into the right mobile page so desktop mutations instantly trigger StoreContext's EventSource sync!
const MOBILE_SSE_BRIDGE_SCRIPT = `
(() => {
  const NativeES = window.EventSource;
  window.__liveSyncStreams = [];
  window.EventSource = function(url, cfg) {
    if (typeof url === 'string' && url.includes('/api/sync/stream')) {
      const fake = {
        url,
        readyState: 1,
        onopen: null,
        onmessage: null,
        onerror: null,
        close() { this.readyState = 2; },
        addEventListener() {},
        removeEventListener() {}
      };
      window.__liveSyncStreams.push(fake);
      setTimeout(() => { if (typeof fake.onopen === 'function') fake.onopen(new Event('open')); }, 60);
      return fake;
    }
    return new NativeES(url, cfg);
  };
  window.__triggerLiveSync = (payload) => {
    const data = JSON.stringify(payload || { type: 'sync' });
    for (const es of (window.__liveSyncStreams || [])) {
      if (es.readyState === 1 && typeof es.onmessage === 'function') {
        try { es.onmessage({ data }); } catch {}
      }
    }
  };
})();
`;

const CURSOR_HELPER_SCRIPT = `
(() => {
  if (window.__guideCursorReady) return;
  window.__guideCursorReady = true;

  const style = document.createElement('style');
  style.textContent = \`
    #__guide_cursor {
      position: fixed;
      top: 0; left: 0;
      width: 28px; height: 28px;
      margin-left: -14px; margin-top: -14px;
      border-radius: 9999px;
      background: rgba(16, 185, 129, 0.28);
      border: 2.5px solid #10b981;
      box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.16), 0 4px 14px rgba(0, 0, 0, 0.25);
      pointer-events: none;
      z-index: 2147483647;
      transform: translate3d(-120px, -120px, 0) scale(1);
      transition: transform 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease;
      opacity: 0;
    }
    #__guide_cursor.pressing {
      transform: var(--pos) scale(0.76);
      background: rgba(16, 185, 129, 0.52);
    }
    .__guide_ripple {
      position: fixed;
      width: 22px; height: 22px;
      margin-left: -11px; margin-top: -11px;
      border-radius: 9999px;
      border: 3px solid #10b981;
      background: rgba(16, 185, 129, 0.22);
      pointer-events: none;
      z-index: 2147483646;
      animation: __guideRippleAnim 520ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }
    @keyframes __guideRippleAnim {
      0% { transform: scale(0.6); opacity: 0.95; }
      100% { transform: scale(2.8); opacity: 0; }
    }
  \`;
  document.head.appendChild(style);
  const dot = document.createElement('div');
  dot.id = '__guide_cursor';
  document.body.appendChild(dot);

  window.__guideMoveTo = (x, y) => {
    dot.style.opacity = '1';
    const t = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)';
    dot.style.setProperty('--pos', t);
    dot.style.transform = t + ' scale(1)';
  };
  window.__guideTapAt = (x, y) => {
    window.__guideMoveTo(x, y);
    dot.classList.add('pressing');
    const r = document.createElement('div');
    r.className = '__guide_ripple';
    r.style.left = Math.round(x) + 'px';
    r.style.top = Math.round(y) + 'px';
    document.body.appendChild(r);
    setTimeout(() => dot.classList.remove('pressing'), 160);
    setTimeout(() => r.remove(), 580);
  };
  window.__guideHideCursor = () => { dot.style.opacity = '0'; };
})();
`;

async function evalJs(cdp: CDPClient, expr: string): Promise<any> {
  const res = await cdp.send('Runtime.evaluate', {
    expression: expr,
    returnByValue: true,
    awaitPromise: true
  });
  return res?.result?.value;
}

async function ensureCursor(cdp: CDPClient): Promise<void> {
  await evalJs(cdp, CURSOR_HELPER_SCRIPT);
}

async function smoothClick(cdp: CDPClient, x: number, y: number, pauseAfterMs = 650): Promise<void> {
  await ensureCursor(cdp);
  await evalJs(cdp, `window.__guideMoveTo(${x}, ${y})`);
  await sleep(360);
  await evalJs(cdp, `window.__guideTapAt(${x}, ${y})`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(75);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(pauseAfterMs);
}

async function findAndClick(
  cdp: CDPClient,
  finderJs: string,
  pauseAfterMs = 700,
  scrollIntoView = true
): Promise<boolean> {
  const pt = await evalJs(
    cdp,
    `(() => {
      const el = (${finderJs});
      if (!el) return null;
      ${scrollIntoView ? "el.scrollIntoView({ behavior: 'instant', block: 'center' });" : ''}
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`
  );
  if (!pt) return false;
  await smoothClick(cdp, pt.x, pt.y, pauseAfterMs);
  return true;
}

async function typeSlowly(cdp: CDPClient, text: string, charDelayMs = 60): Promise<void> {
  for (const ch of text) {
    await cdp.send('Input.insertText', { text: ch });
    await sleep(charDelayMs);
  }
}

async function clearAndType(cdp: CDPClient, finderJs: string, text: string, charDelayMs = 55): Promise<boolean> {
  const clicked = await findAndClick(cdp, finderJs, 160);
  if (!clicked) return false;
  await evalJs(
    cdp,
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
  await sleep(100);
  await typeSlowly(cdp, text, charDelayMs);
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

interface BeatMark {
  id: string;
  rawStartMs: number;
  rawEndMs: number;
  targetStartSec: number;
  targetEndSec: number;
}

interface ScreencastRecorder {
  captureNow: (forcedTs?: number) => Promise<void>;
  stopAndEncode: (
    outMp4: string,
    targetSec: number,
    beatMarks: BeatMark[],
    lastShotPath?: string
  ) => Promise<{ frames: number; rawSec: number }>;
}

async function startLiveRecording(cdp: CDPClient, tag: string, maxW: number, maxH: number): Promise<ScreencastRecorder> {
  const framesDir = path.join(TMP_ROOT, `frames_${tag}_${Date.now()}`);
  fs.mkdirSync(framesDir, { recursive: true });
  const frames: Array<{ file: string; ts: number }> = [];
  let idx = 0;

  const captureNow = async (forcedTs?: number) => {
    try {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 87 });
      if (shot?.data) {
        const file = path.join(framesDir, `f_${String(idx++).padStart(5, '0')}.jpg`);
        fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
        frames.push({ file, ts: forcedTs ?? Date.now() });
      }
    } catch { /* ignore */ }
  };

  const unsub = cdp.on('Page.screencastFrame', async (params: any) => {
    try {
      const file = path.join(framesDir, `f_${String(idx++).padStart(5, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(params.data, 'base64'));
      frames.push({ file, ts: Date.now() });
    } catch { /* ignore */ }
    try {
      await cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId });
    } catch { /* ignore */ }
  });

  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 86,
    maxWidth: maxW,
    maxHeight: maxH,
    everyNthFrame: 1
  });

  await captureNow();

  return {
    captureNow,
    stopAndEncode: async (
      outMp4: string,
      targetSec: number,
      beatMarks: BeatMark[],
      lastShotPath?: string
    ) => {
      try { await cdp.send('Page.stopScreencast'); } catch { /* ignore */ }
      unsub();

      const lastEndMs = beatMarks.length > 0 ? beatMarks[beatMarks.length - 1].rawEndMs : Date.now();
      await captureNow(lastEndMs);
      if (lastShotPath && frames.length > 0) {
        fs.mkdirSync(path.dirname(lastShotPath), { recursive: true });
        fs.copyFileSync(frames[frames.length - 1].file, lastShotPath);
      }

      if (frames.length === 0) throw new Error(`No frames captured for ${tag}`);
      frames.sort((a, b) => a.ts - b.ts);

      // Build PIECEWISE BEAT-LOCKED ffconcat timeline so every beat's visuals align to the exact spoken ms!
      const lines: string[] = ['ffconcat version 1.0'];
      let lastEmittedFile = frames[0].file;

      const emitFrame = (filePath: string, durSec: number) => {
        if (durSec < 0.01) return;
        lines.push(`file '${filePath.replace(/'/g, "'\\''")}'`);
        lines.push(`duration ${durSec.toFixed(4)}`);
        lastEmittedFile = filePath;
      };

      const findLatestBefore = (tsMs: number): string => {
        let best = frames[0].file;
        for (const f of frames) {
          if (f.ts <= tsMs) best = f.file;
          else break;
        }
        return best;
      };

      // Opening lead silence holds the crisp initial frame cleanly before Beat 0 begins
      const firstBeatStart = beatMarks.length > 0 ? beatMarks[0].targetStartSec : 0;
      if (firstBeatStart > 0.01) {
        emitFrame(frames[0].file, firstBeatStart);
      }

      for (let b = 0; b < beatMarks.length; b++) {
        const bm = beatMarks[b];
        const segDur = Math.max(0.05, bm.targetEndSec - bm.targetStartSec);
        const rawSpan = Math.max(100, bm.rawEndMs - bm.rawStartMs);
        const scale = segDur / (rawSpan / 1000);

        const segFrames = frames.filter((f) => f.ts >= bm.rawStartMs && f.ts <= bm.rawEndMs);
        const startAnchorFile = findLatestBefore(bm.rawStartMs);

        if (segFrames.length === 0) {
          emitFrame(startAnchorFile, segDur);
          continue;
        }

        // If first captured frame inside the beat starts slightly after rawStartMs, bridge smoothly from startAnchorFile
        let emittedInBeat = 0;
        if (segFrames[0].ts > bm.rawStartMs + 25) {
          const leadGap = Math.max(0.015, ((segFrames[0].ts - bm.rawStartMs) / 1000) * scale);
          emitFrame(startAnchorFile, leadGap);
          emittedInBeat += leadGap;
        }

        for (let i = 0; i < segFrames.length; i++) {
          const cur = segFrames[i];
          const nextTs = i + 1 < segFrames.length ? Math.max(cur.ts + 15, segFrames[i + 1].ts) : bm.rawEndMs;
          const rawStep = Math.max(0.015, (nextTs - cur.ts) / 1000);
          let stepDur = Math.max(0.015, rawStep * scale);
          if (i === segFrames.length - 1) {
            stepDur = Math.max(0.015, segDur - emittedInBeat);
          } else if (emittedInBeat + stepDur > segDur - 0.015) {
            stepDur = Math.max(0.015, segDur - emittedInBeat);
          }
          emitFrame(cur.file, stepDur);
          emittedInBeat += stepDur;
          if (emittedInBeat >= segDur - 0.005) break;
        }

        if (emittedInBeat < segDur - 0.01) {
          emitFrame(segFrames[segFrames.length - 1].file, segDur - emittedInBeat);
        }
      }

      // Close concat stream cleanly
      lines.push(`file '${lastEmittedFile.replace(/'/g, "'\\''")}'`);
      const concatPath = path.join(framesDir, 'list.ffconcat');
      fs.writeFileSync(concatPath, lines.join('\n'), 'utf8');

      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f', 'concat',
          '-safe', '0',
          '-i', concatPath,
          '-vf', `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2`,
          '-t', targetSec.toFixed(3),
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '20',
          '-pix_fmt', 'yuv420p',
          '-an',
          outMp4
        ],
        { stdio: 'pipe' }
      );

      const totalRawSec =
        beatMarks.length > 0
          ? (beatMarks[beatMarks.length - 1].rawEndMs - beatMarks[0].rawStartMs) / 1000
          : 0;
      fs.rmSync(framesDir, { recursive: true, force: true });
      return { frames: frames.length, rawSec: totalRawSec };
    }
  };
}

function applyGroupsMutation(shared: SharedLiveStore, body: any): void {
  if (Array.isArray(body?.groups)) {
    shared.groups = body.groups;
    shared.gv++;
    return;
  }
  if (body?.delta) {
    const { changedGroups = [], deletedGroupIds = [], order = [] } = body.delta;
    const byId = new Map<string, any>();
    for (const g of shared.groups) {
      if (g?.id) byId.set(String(g.id), g);
    }
    for (const id of deletedGroupIds) byId.delete(String(id));
    for (const g of changedGroups) {
      if (g?.id) byId.set(String(g.id), g);
    }
    const next: any[] = [];
    const seen = new Set<string>();
    for (const id of order) {
      const k = String(id);
      if (byId.has(k) && !seen.has(k)) {
        next.push(byId.get(k));
        seen.add(k);
      }
    }
    for (const [k, g] of byId.entries()) {
      if (!seen.has(k)) next.push(g);
    }
    shared.groups = next;
    shared.gv++;
  }
}

async function attachApiMock(
  cdp: CDPClient,
  side: 'desktop' | 'mobile',
  shared: SharedLiveStore,
  onSharedMutated: () => void
): Promise<() => void> {
  await cdp.send('Fetch.enable', {
    patterns: [
      { urlPattern: `${BASE_URL}/api/auth/*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/sync*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/groups*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/settings*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/orders*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/promos*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/owner/*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/ops/*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/health*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/presence/*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/messages/*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/feedback*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/sales/*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/chat*`, requestStage: 'Request' },
      { urlPattern: `${BASE_URL}/api/v1/integration/*`, requestStage: 'Request' }
    ]
  });

  const fulfillJson = async (requestId: string, body: any, status = 200) => {
    const text = JSON.stringify(body);
    await cdp.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: status,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json; charset=utf-8' },
        { name: 'Cache-Control', value: 'no-store' }
      ],
      body: Buffer.from(text, 'utf8').toString('base64')
    });
  };

  return cdp.on('Fetch.requestPaused', async (ev: any) => {
    const reqId = ev.requestId;
    const urlStr: string = ev.request.url;
    const method: string = (ev.request.method || 'GET').toUpperCase();
    const u = new URL(urlStr);
    const p = u.pathname;
    let bodyObj: any = {};
    if (ev.request.postData) {
      try { bodyObj = JSON.parse(ev.request.postData); } catch { /* ignore */ }
    }

    try {
      // Pass through real product images, logos, and media assets served by localhost:3000
      if (
        p.startsWith('/api/img/') ||
        p.startsWith('/api/images/') ||
        p.startsWith('/api/uploads/') ||
        p.startsWith('/api/media/') ||
        /\.(png|jpe?g|webp|gif|svg|ico|mp4|vtt|woff2?)$/i.test(p)
      ) {
        return await cdp.send('Fetch.continueRequest', { requestId: reqId });
      }

      if (p === '/api/auth/session') {
        if (side === 'mobile') {
          return await fulfillJson(reqId, {
            ok: true,
            authenticated: true,
            session: { role: 'customer', userId: DEMO_CUSTOMER.customerNumber },
            customer: DEMO_CUSTOMER,
            token: 'demo-customer-token'
          });
        }
        if (shared.desktopRole === 'owner') {
          return await fulfillJson(reqId, {
            ok: true,
            authenticated: true,
            session: { role: 'owner', userId: DEMO_OWNER.ownerId },
            owner: DEMO_OWNER,
            token: 'demo-owner-token'
          });
        }
        return await fulfillJson(reqId, { ok: true, authenticated: false, session: null });
      }

      if (p === '/api/auth/unified-login' || p === '/api/auth/owner-login') {
        shared.desktopRole = 'owner';
        return await fulfillJson(reqId, {
          ok: true,
          success: true,
          role: 'owner',
          session: { role: 'owner', userId: DEMO_OWNER.ownerId },
          owner: DEMO_OWNER,
          token: 'demo-owner-token'
        });
      }

      if (p === '/api/sync/ticket') {
        return await fulfillJson(reqId, { ok: true, ticket: 'demo-live-ticket' });
      }

      if (p === '/api/sync') {
        const isAuth = side === 'mobile' || shared.desktopRole === 'owner';
        const role = side === 'mobile' ? 'customer' : shared.desktopRole === 'owner' ? 'owner' : 'guest';
        return await fulfillJson(reqId, {
          ok: true,
          role,
          authenticated: isAuth,
          gv: shared.gv,
          ov: isAuth ? shared.ov : -1,
          sv: shared.sv,
          mv: isAuth ? 1 : -1,
          cv: isAuth ? 1 : -1,
          groups: shared.groups,
          orders:
            side === 'mobile'
              ? shared.orders.filter((o) => o.customerNumber === DEMO_CUSTOMER.customerNumber)
              : isAuth
              ? shared.orders
              : [],
          settings: shared.settings,
          messages: [],
          chats: []
        });
      }

      if (p === '/api/groups' && (method === 'PUT' || method === 'POST')) {
        applyGroupsMutation(shared, bodyObj);
        onSharedMutated();
        return await fulfillJson(reqId, { ok: true, gv: shared.gv });
      }

      if (p === '/api/settings' && (method === 'PUT' || method === 'POST' || method === 'PATCH')) {
        const patch = bodyObj?.settings || bodyObj || {};
        if (bodyObj?.partial) {
          shared.settings = { ...shared.settings, ...patch };
        } else {
          shared.settings = { ...shared.settings, ...patch };
        }
        shared.sv++;
        onSharedMutated();
        return await fulfillJson(reqId, { ok: true, sv: shared.sv, settings: shared.settings });
      }

      if (p === '/api/orders' && method === 'GET') {
        const list =
          side === 'mobile'
            ? shared.orders.filter((o) => o.customerNumber === DEMO_CUSTOMER.customerNumber)
            : shared.orders;
        return await fulfillJson(reqId, { ok: true, ov: shared.ov, orders: list });
      }
      if (p === '/api/orders' && (method === 'POST' || method === 'PUT')) {
        const incoming = Array.isArray(bodyObj?.orders) ? bodyObj.orders : [];
        for (const ord of incoming) {
          const idx = shared.orders.findIndex((o) => o.id === ord.id);
          if (idx >= 0) shared.orders[idx] = { ...shared.orders[idx], ...ord };
          else shared.orders.unshift(ord);
        }
        shared.ov++;
        onSharedMutated();
        return await fulfillJson(reqId, { ok: true, ov: shared.ov, orders: shared.orders });
      }

      if (p === '/api/promos' && method === 'GET') {
        return await fulfillJson(reqId, { ok: true, promos: shared.promos });
      }
      if (p === '/api/promos' && method === 'POST') {
        const newPromo = {
          id: `promo-${Date.now()}`,
          code: String(bodyObj.code || 'FESTIVE15').toUpperCase(),
          type: bodyObj.type || 'percent',
          value: Number(bodyObj.value) || 15,
          minOrder: Number(bodyObj.minOrder) || 0,
          maxUses: Number(bodyObj.maxUses) || 100,
          usedCount: 0,
          active: true,
          note: bodyObj.note || 'Live demo coupon',
          createdAt: new Date().toISOString()
        };
        shared.promos.unshift(newPromo);
        return await fulfillJson(reqId, { ok: true, promo: newPromo, promos: shared.promos });
      }
      if (p.startsWith('/api/promos/')) {
        return await fulfillJson(reqId, { ok: true, promos: shared.promos });
      }

      if (p === '/api/owner/customers-live') {
        return await fulfillJson(reqId, {
          ok: true,
          activeCustomers: 18,
          totalRegisteredCustomers: 142,
          customers: DEMO_ACTIVE_USERS
        });
      }

      if (p === '/api/owner/customers') {
        return await fulfillJson(reqId, {
          ok: true,
          total: DEMO_ACTIVE_USERS.length,
          customers: DEMO_ACTIVE_USERS
        });
      }

      if (p === '/api/owner/nepal-trends') {
        return await fulfillJson(reqId, {
          ok: true,
          generatedAt: new Date().toISOString(),
          summary: 'Strong seasonal demand for festive kurta sets, cotton shirts, and polarized sunglasses across Kathmandu Valley and Pokhara.',
          trends: [
            { title: 'Festive Kurta & Combo Sets', growth: '+42%', region: 'Kathmandu & Pokhara', action: 'Highlight Bundles category on top banner' },
            { title: 'Lightweight Linen & Cotton Shirts', growth: '+28%', region: 'Lalitpur & Chitwan', action: 'Keep M and L sizes well stocked' },
            { title: 'UV Sunglasses & Classic Watches', growth: '+31%', region: 'Nationwide', action: 'Pair as upsell accessories' }
          ]
        });
      }

      if (p === '/api/owner/seo/audit') {
        return await fulfillJson(reqId, {
          ok: true,
          score: 94,
          siteUrl: 'https://trendwarenepal.com',
          sitemapUrl: '/sitemap.xml',
          feedUrl: '/api/feed/google-shopping.xml',
          checks: [
            { id: 'meta', label: 'Meta Title & OpenGraph', status: 'ok', detail: 'Configured cleanly' },
            { id: 'sitemap', label: 'XML Sitemap & Robots.txt', status: 'ok', detail: 'All product pages indexed' },
            { id: 'schema', label: 'Product JSON-LD Rich Results', status: 'ok', detail: 'Prices in NPR with availability' }
          ]
        });
      }

      if (p === '/api/ops/health' || p === '/api/health') {
        return await fulfillJson(reqId, {
          ok: true,
          status: 'ok',
          level: 'ok',
          uptimeSec: 86400,
          checks: [
            { name: 'Store Sync', status: 'ok', detail: 'Healthy (12ms)' },
            { name: 'Catalog Storage', status: 'ok', detail: 'Synced & backed up' },
            { name: 'Order Pipeline', status: 'ok', detail: 'Operational' }
          ]
        });
      }

      if (p === '/api/auth/owner-backup-codes') {
        return await fulfillJson(reqId, {
          ok: true,
          remaining: 8,
          codes: ['DEMO-8A4K', 'DEMO-2M9P', 'DEMO-7X3Q', 'DEMO-5R1N']
        });
      }

      if (p === '/api/owner/push/stats') {
        return await fulfillJson(reqId, { ok: true, subscribers: 86, configured: true });
      }

      if (p === '/api/owner/sales-ledger' || p === '/api/sales/ledger') {
        return await fulfillJson(reqId, { ok: true, entries: shared.salesLedger });
      }

      if (p === '/api/owner/feedback' || p === '/api/feedback') {
        return await fulfillJson(reqId, { ok: true, reviews: [] });
      }

      if (p === '/api/presence/ping' || p === '/api/presence/leave' || p === '/api/messages/read') {
        return await fulfillJson(reqId, { ok: true });
      }

      if (p === '/api/owner/push/sale-broadcast') {
        return await fulfillJson(reqId, { ok: true, sent: 86 });
      }

      if (p === '/api/v1/integration/manifest') {
        return await fulfillJson(reqId, {
          ok: true,
          version: '1.4.0',
          generatedAt: new Date().toISOString(),
          summary: { features: 18, pages: 12, workflows: 9, endpoints: 46 },
          hubs: [
            { id: 'customer', name: 'Customer Storefront', access: 'public + customer', endpoints: 19 },
            { id: 'owner', name: 'Owner Management Hub', access: 'owner-only', endpoints: 27 }
          ]
        });
      }
      if (p === '/api/v1/integration/completeness') {
        return await fulfillJson(reqId, {
          ok: true,
          foundInCode: 46,
          documented: 46,
          apiOperations: 46,
          workflows: 9,
          coveragePercent: 100
        });
      }
      if (p === '/api/v1/integration/live') {
        return await fulfillJson(reqId, { ok: true, status: 'healthy', activeClients: 3 });
      }

      return await fulfillJson(reqId, { ok: true });
    } catch {
      try { await cdp.send('Fetch.continueRequest', { requestId: reqId }); } catch { /* ignore */ }
    }
  });
}

async function bootViewport(
  cdp: CDPClient,
  width: number,
  height: number,
  isMobile: boolean,
  initialStorage: Record<string, string>,
  sessionToken: string | null,
  readyCheckJs: string,
  label: string
): Promise<void> {
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const unsubEx = cdp.on('Runtime.exceptionThrown', (params: any) => {
    const desc = params?.exceptionDetails?.exception?.description || params?.exceptionDetails?.text || '';
    if (desc && !desc.includes('@vite/client')) console.error(`[browser:${label}] Exception:`, desc.slice(0, 300));
  });
  const unsubCon = cdp.on('Runtime.consoleAPICalled', (params: any) => {
    if (params?.type === 'error') {
      const txt = (params.args || []).map((a: any) => a?.value || a?.description || '').join(' ');
      if (txt && !txt.includes('@vite/client')) console.error(`[browser:${label}] console.error:`, txt.slice(0, 300));
    }
  });
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: isMobile ? 2 : 1,
    mobile: isMobile,
    hasTouch: isMobile
  });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: MOBILE_SSE_BRIDGE_SCRIPT });
  await cdp.send('Page.navigate', { url: BASE_URL });
  await sleep(1400);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await evalJs(
        cdp,
        `(() => {
          try { localStorage.clear(); sessionStorage.clear(); } catch {}
          const init = ${JSON.stringify(initialStorage)};
          for (const [k, v] of Object.entries(init)) {
            try { localStorage.setItem(k, v); } catch {}
          }
          const tok = ${JSON.stringify(sessionToken)};
          if (tok) {
            try { sessionStorage.setItem('np_session_token', tok); } catch {}
          }
          return true;
        })()`
      );
      break;
    } catch {
      await sleep(400);
    }
  }
  await cdp.send('Page.reload', { ignoreCache: false });
  await sleep(900);

  let isReady = false;
  for (let i = 0; i < 45; i++) {
    try {
      const ready = await evalJs(cdp, readyCheckJs);
      if (ready) {
        isReady = true;
        break;
      }
    } catch { /* context resetting during reload */ }
    await sleep(300);
  }
  if (!isReady) {
    unsubEx();
    unsubCon();
    const preview = await evalJs(cdp, `document.body.innerText.slice(0, 200)`).catch(() => '');
    throw new Error(`[bootViewport:${label}] Ready check never passed! Body preview: ${JSON.stringify(preview)}`);
  }
  unsubEx();
  unsubCon();
  await sleep(500);
  await ensureCursor(cdp);
}

type AlignedSceneTimeline = SceneAudioTimeline & { preMixedAudio?: boolean };

function loadSceneBeatTimelines(): Record<string, { targetClipSec: number; timeline: AlignedSceneTimeline }> {
  const beatsFile = path.join(AUDIO_DIR, 'beats_timeline.json');
  if (!fs.existsSync(beatsFile)) {
    throw new Error(`Missing ${beatsFile} — run align_owner_audio.ts or owner_tts.ts first.`);
  }
  const raw = JSON.parse(fs.readFileSync(beatsFile, 'utf8')) as Record<string, AlignedSceneTimeline>;
  const out: Record<string, { targetClipSec: number; timeline: AlignedSceneTimeline }> = {};
  OWNER_GUIDE_SCENES.forEach((sc, idx) => {
    const tl = raw[sc.id];
    if (!tl) throw new Error(`Missing beat timeline for ${sc.id}`);
    const isLast = idx === OWNER_GUIDE_SCENES.length - 1;
    const isPreMixed = Boolean(tl.preMixedAudio);
    const spokenWindow = isPreMixed ? tl.totalSpeechSec : tl.totalSpeechSec + LEAD_SILENCE + TAIL_SILENCE;
    const targetClipSec = Number((isLast ? spokenWindow : spokenWindow + FADE_SEC).toFixed(3));
    out[sc.id] = { targetClipSec, timeline: tl };
  });
  return out;
}

function spawnChrome(port: number, userDataDir: string): ChildProcess {
  fs.mkdirSync(userDataDir, { recursive: true });
  return spawn(
    CHROME_BIN,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--window-size=1280,844',
      'about:blank'
    ],
    { stdio: 'ignore' }
  );
}

async function runScene(
  sceneId: string,
  targetSec: number,
  audioTimeline: AlignedSceneTimeline,
  desktopCdp: CDPClient,
  mobileCdp: CDPClient,
  force: boolean
): Promise<void> {
  const leftOut = path.join(CLIPS_DIR, `${sceneId}_desktop.mp4`);
  const rightOut = path.join(CLIPS_DIR, `${sceneId}_mobile.mp4`);
  if (!force && fs.existsSync(leftOut) && fs.existsSync(rightOut) && fs.statSync(leftOut).size > 20_000 && fs.statSync(rightOut).size > 20_000) {
    console.log(`[owner-rec] Skipping cached ${sceneId}`);
    return;
  }

  const shared = createSharedStore(sceneId === '01_owner_login' ? 'guest' : 'owner');
  const notifyBothLiveSync = () => {
    const payload = { type: 'sync', gv: shared.gv, sv: shared.sv, ov: shared.ov };
    const expr = `window.__triggerLiveSync && window.__triggerLiveSync(${JSON.stringify(payload)})`;
    void mobileCdp.send('Runtime.evaluate', { expression: expr }).catch(() => {});
    void desktopCdp.send('Runtime.evaluate', { expression: expr }).catch(() => {});
  };

  const unsubDesk = await attachApiMock(desktopCdp, 'desktop', shared, notifyBothLiveSync);
  const unsubMob = await attachApiMock(mobileCdp, 'mobile', shared, () => {});
  try {
    const desktopStorage: Record<string, string> =
      sceneId === '01_owner_login'
        ? {}
        : {
            np_screen_v1: 'store',
            np_active_portal_v1: 'owner',
            np_owner_session_v1: 'true',
            np_cols_view_v1: '4'
          };

    const mobileStorage: Record<string, string> = {
      np_screen_v1: 'store',
      np_active_portal_v1: 'customer',
      np_current_customer_v1: JSON.stringify(DEMO_CUSTOMER),
      np_cols_view_v1: '2',
      np_cols_mobile_v1: '2'
    };

    await bootViewport(
      desktopCdp,
      1280,
      720,
      false,
      desktopStorage,
      sceneId === '01_owner_login' ? null : 'demo-owner-token',
      sceneId === '01_owner_login'
        ? `Boolean(document.body.innerText.includes('Sign In'))`
        : `Boolean(document.querySelector('[data-testid="owner-bottom-nav-desktop"]'))`,
      `${sceneId}:desktop`
    );
    await bootViewport(
      mobileCdp,
      390,
      844,
      true,
      mobileStorage,
      'demo-customer-token',
      `Boolean(document.querySelector('[data-testid="header-cart-button"]'))`,
      `${sceneId}:mobile`
    );

    await sleep(900);

    const [leftRec, rightRec] = await Promise.all([
      startLiveRecording(desktopCdp, `${sceneId}_L`, 1280, 720),
      startLiveRecording(mobileCdp, `${sceneId}_R`, 390, 844)
    ]);

    const beatMarks: BeatMark[] = [];
    const leadOffset = audioTimeline.preMixedAudio ? 0 : LEAD_SILENCE;
    const runBeat = async (beatIndex: number, fn: () => Promise<void>) => {
      const bt = audioTimeline.beats[beatIndex];
      if (!bt) throw new Error(`Scene ${sceneId} missing beat index ${beatIndex}`);
      const nextBt = audioTimeline.beats[beatIndex + 1];
      const targetStartSec = leadOffset + bt.startSec;
      const targetEndSec = nextBt ? leadOffset + nextBt.startSec : targetSec;

      const rawStartMs = Date.now();
      await Promise.all([leftRec.captureNow(rawStartMs), rightRec.captureNow(rawStartMs)]);
      await fn();
      const rawEndMs = Math.max(rawStartMs + 250, Date.now());
      await Promise.all([leftRec.captureNow(rawEndMs), rightRec.captureNow(rawEndMs)]);

      beatMarks.push({
        id: bt.id,
        rawStartMs,
        rawEndMs,
        targetStartSec,
        targetEndSec
      });
    };

    const clickByText = (cdp: CDPClient, rx: string, rootSel = 'document', minTop = 0, pauseMs = 600) =>
      findAndClick(
        cdp,
        `(() => {
          const root = ${rootSel === 'document' ? 'document' : `document.querySelector(${JSON.stringify(rootSel)}) || document`};
          const els = Array.from(root.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="tab"]'));
          const re = ${rx};
          return els.find((el) => {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0 || r.top < ${minTop}) return false;
            const t = (el.textContent || el.getAttribute('aria-label') || '').trim();
            return re.test(t);
          }) || null;
        })()`,
        pauseMs
      );

    const hoverEl = async (cdp: CDPClient, finderJs: string, pauseMs = 500) => {
      await ensureCursor(cdp);
      const pt = await evalJs(
        cdp,
        `(() => {
          const el = (${finderJs});
          if (!el) return null;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return null;
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`
      );
      if (pt) {
        await evalJs(cdp, `window.__guideMoveTo(${pt.x}, ${pt.y})`);
        await sleep(pauseMs);
      }
    };

    const openOwnerSlider = async () => {
      const alreadyOpen = await evalJs(
        desktopCdp,
        `(() => {
          const el = document.querySelector('aside [data-testid="owner-slider-guide-video-btn"]');
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left >= -20;
        })()`
      );
      if (alreadyOpen) return;
      await findAndClick(
        desktopCdp,
        `document.querySelector('[data-testid="header-menu-button"]') || document.querySelector('header button[aria-label*="menu" i]') || document.querySelector('header button')`,
        500
      );
      for (let w = 0; w < 18; w++) {
        const open = await evalJs(
          desktopCdp,
          `(() => {
            const el = document.querySelector('aside [data-testid="owner-slider-guide-video-btn"]');
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.left >= -20;
          })()`
        );
        if (open) break;
        await sleep(120);
      }
      await sleep(250);
    };

    const closeTopDialog = async () => {
      const closed = await findAndClick(
        desktopCdp,
        `(() => {
          const isVis = (el) => {
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          };
          const overlays = Array.from(document.querySelectorAll('[role="dialog"], div.fixed.inset-0')).filter((el) => {
            if (el.tagName === 'ASIDE' || el.querySelector('aside [data-testid="owner-slider-guide-video-btn"]')) return false;
            const r = el.getBoundingClientRect();
            return r.width > 200 && r.height > 200;
          });
          const d = overlays[overlays.length - 1];
          if (!d) return null;
          const btns = Array.from(d.querySelectorAll('button')).filter(
            (b) =>
              isVis(b) &&
              !b.hasAttribute('data-sheet-grab-handle') &&
              b.getAttribute('data-testid') !== 'sheet-grab-handle' &&
              b.getAttribute('data-testid') !== 'sheet-fullscreen-toggle'
          );
          return (
            btns.find((b) => Boolean(b.querySelector('svg.lucide-x'))) ||
            btns.find((b) => /^close$|^cancel$|^done$/i.test((b.textContent || '').trim())) ||
            btns.find((b) => /^close/i.test((b.getAttribute('aria-label') || b.getAttribute('title') || '').trim())) ||
            null
          );
        })()`,
        450,
        false
      );
      if (!closed) {
        await desktopCdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
        await desktopCdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
        await sleep(450);
      }
      await sleep(250);
    };

    // ==================== 28 EXACT BEAT-LOCKED LIVE CHOREOGRAPHIES ====================
    if (sceneId === '01_owner_login') {
      // Beat 0: Welcome — left desktop homepage, right mobile storefront scrolling gently
      await runBeat(0, async () => {
        await sleep(500);
        await smoothScroll(mobileCdp, 240, 1100);
        await sleep(350);
        await smoothScroll(mobileCdp, 0, 850);
        await sleep(400);
      });

      // Beat 1: Click Sign In button at top right of homepage -> Sign In modal opens
      await runBeat(1, async () => {
        await clickByText(desktopCdp, '/sign in/i', 'document', 0, 400);
        for (let w = 0; w < 25; w++) {
          const hasInput = await evalJs(desktopCdp, `Boolean(document.querySelector('input[type="password"]'))`);
          if (hasInput) break;
          await sleep(200);
        }
        await sleep(700);
      });

      // Beat 2: Enter masked demo Owner ID & Password
      await runBeat(2, async () => {
        await clearAndType(
          desktopCdp,
          `document.querySelector('input[placeholder*="mobile" i], input[placeholder*="username" i]')`,
          'owner-demo',
          80
        );
        await sleep(280);
        await clearAndType(
          desktopCdp,
          `document.querySelector('input[type="password"]')`,
          'DemoPass#2026',
          80
        );
        await sleep(750);
      });

      // Beat 3: Submit Sign In -> enters real Owner Hub (Management Hub) live!
      await runBeat(3, async () => {
        await findAndClick(desktopCdp, `document.querySelector('form button[type="submit"]')`, 500);
        for (let w = 0; w < 25; w++) {
          const entered = await evalJs(desktopCdp, `Boolean(document.querySelector('[data-testid="owner-bottom-nav-desktop"]'))`);
          if (entered) break;
          await sleep(200);
        }
        await sleep(850);
        await smoothScroll(desktopCdp, 140, 750);
        await sleep(450);
        await smoothScroll(desktopCdp, 0, 650);
        await sleep(550);
      });
    } else if (sceneId === '02_dashboard_metrics') {
      // Beat 0: Split-screen overview — Owner Dashboard on Computer (left) & Live Customer Mobile (right)
      await runBeat(0, async () => {
        await hoverEl(desktopCdp, `document.querySelector('[data-testid="total-sales"]')`, 600);
        await smoothScroll(mobileCdp, 260, 1200);
        await sleep(450);
        await smoothScroll(mobileCdp, 0, 1000);
        await sleep(450);
      });

      // Beat 1: Click Total Sales KPI card live (All time -> Today -> This month -> All time)
      await runBeat(1, async () => {
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="total-sales"]')`, 900);
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="total-sales"]')`, 900);
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="total-sales"]')`, 900);
      });

      // Beat 2: Click Insights -> wait for Sales Insights report (Best Sellers + Reset option) -> close
      await runBeat(2, async () => {
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="owner-nav-insights-desktop"]')`, 500);
        for (let w = 0; w < 25; w++) {
          const loaded = await evalJs(
            desktopCdp,
            `Boolean(document.body.innerText.includes('Sales Insights') && !document.querySelector('[role="dialog"] .animate-pulse'))`
          );
          if (loaded) break;
          await sleep(160);
        }
        await sleep(1200);
        await evalJs(
          desktopCdp,
          `(() => {
            const d = Array.from(document.querySelectorAll('[role="dialog"], div.fixed.inset-0')).pop();
            const sc = d?.querySelector('.overflow-y-auto') || d;
            if (sc) sc.scrollTo({ top: sc.scrollHeight, behavior: 'smooth' });
          })()`
        );
        await sleep(1300);
        await closeTopDialog();
      });

      // Beat 3: Products, Categories, Active 24h Customers, Operations Center & Nepal Trends
      await runBeat(3, async () => {
        await hoverEl(desktopCdp, `Array.from(document.querySelectorAll('div')).find((d) => /^Products\\s+\\d+$/.test((d.innerText||'').trim()))`, 450);
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="open-active-customers-btn"]')`, 1250);
        await closeTopDialog();
        await clickByText(desktopCdp, '/Operations Center/i', 'document', 0, 1200);
        await closeTopDialog();
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="open-nepal-trends-btn"]')`, 1350);
        await closeTopDialog();
      });
    } else if (sceneId === '03_upload_products') {
      // Beat 0: Click green + Upload button in the floating bottom bar
      await runBeat(0, async () => {
        await sleep(500);
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="owner-nav-upload-desktop"]')`, 1000);
      });

      // Beat 1: Showcase Single Upload, Group Upload, and Combo Upload options clearly
      await runBeat(1, async () => {
        await hoverEl(
          desktopCdp,
          `Array.from(document.querySelectorAll('[data-testid="owner-desktop-upload-menu"] button')).find((b) => /Single Upload/i.test(b.textContent || ''))`,
          800
        );
        await hoverEl(
          desktopCdp,
          `Array.from(document.querySelectorAll('[data-testid="owner-desktop-upload-menu"] button')).find((b) => /Group Upload/i.test(b.textContent || ''))`,
          800
        );
        await hoverEl(
          desktopCdp,
          `Array.from(document.querySelectorAll('[data-testid="owner-desktop-upload-menu"] button')).find((b) => /Combo Upload/i.test(b.textContent || ''))`,
          800
        );
      });

      // Beat 2: Open Single Upload -> fill Name, Price, Women Category, scroll to Smart Size Chart & Save
      await runBeat(2, async () => {
        await findAndClick(
          desktopCdp,
          `Array.from(document.querySelectorAll('[data-testid="owner-desktop-upload-menu"] button')).find((b) => /Single Upload/i.test(b.textContent || ''))`,
          700
        );
        await clearAndType(
          desktopCdp,
          `document.querySelector('[role="dialog"] input[placeholder*="name" i], [role="dialog"] input[type="text"]')`,
          'Himalayan Pashmina Shawl',
          50
        );
        await clearAndType(
          desktopCdp,
          `document.querySelector('[role="dialog"] input[type="number"], [role="dialog"] input[placeholder*="1499" i]')`,
          '2450',
          65
        );
        await clickByText(desktopCdp, '/^Women$/i', '[role="dialog"]', 0, 450);
        await evalJs(
          desktopCdp,
          `(() => {
            const dlg = document.querySelector('[role="dialog"]');
            const scroller = dlg?.querySelector('.overflow-y-auto') || dlg;
            if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
          })()`
        );
        await sleep(1100);
        await closeTopDialog();
      });

      // Beat 3: EXACT LIVE SYNC — New product publishes into BOTH Owner Catalog & Mobile Storefront RIGHT NOW!
      await runBeat(3, async () => {
        const coverImg =
          shared.groups
            .flatMap((g: any) => g.items || [])
            .map((it: any) => (it?.imageUrl || it?.image || (Array.isArray(it?.images) ? it.images[0] : '') || '').trim())
            .find(Boolean) || '';
        const newGroup = {
          id: `group-live-shawl-${Date.now()}`,
          name: 'Himalayan Pashmina Shawl',
          category: 'women',
          gender: 'women',
          subCategory: 'Shawls & Wraps',
          createdAt: Date.now(),
          items: [
            {
              id: `demo-live-shawl-${Date.now()}`,
              code: 'TW-990',
              name: 'Himalayan Pashmina Shawl',
              price: 2450,
              category: 'women',
              gender: 'women',
              subCategory: 'Shawls & Wraps',
              sizes: ['Free Size', 'M', 'L'],
              imageUrl: coverImg,
              image: coverImg,
              images: coverImg ? [coverImg] : [],
              description: 'Hand-woven soft Himalayan pashmina shawl for festive evenings.',
              createdAt: Date.now()
            }
          ]
        };
        shared.groups = [newGroup, ...shared.groups];
        shared.gv++;
        notifyBothLiveSync();
        await sleep(900);
        await smoothScroll(mobileCdp, 260, 1000);
        await sleep(1500);
      });
    } else if (sceneId === '04_catalog_edits') {
      // Beat 0: Scroll to Catalog, demonstrate Search & Category Filters live (Men -> All)
      await runBeat(0, async () => {
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="owner-nav-catalog-desktop"]')`, 600);
        await smoothScroll(desktopCdp, 260, 650);
        await clickByText(desktopCdp, '/^Men\\s*\\(/i', 'document', 0, 850);
        await clickByText(desktopCdp, '/All\\s*\\(/i', 'document', 0, 800);
      });

      // Beat 1: Edit price -> 1750 -> save -> open 3-dot card menu (QR/Details & Out of Stock) -> confirm Out of Stock
      await runBeat(1, async () => {
        await findAndClick(
          desktopCdp,
          `(() => {
            const sec = document.querySelector('#owner-catalog-section') || document;
            return Array.from(sec.querySelectorAll('button')).find((b) => /^Edit$/i.test((b.textContent || '').trim()));
          })()`,
          800
        );
        await clearAndType(
          desktopCdp,
          `(() => { const d = Array.from(document.querySelectorAll('[role="dialog"], div.fixed.inset-0')).pop(); return d ? d.querySelector('input[type="number"]') : null; })()`,
          '1750',
          80
        );
        await sleep(450);
        await clickByText(desktopCdp, '/Save Changes|Save/i', 'document', 0, 600);
        await closeTopDialog();
        await findAndClick(
          desktopCdp,
          `(() => {
            const sec = document.querySelector('#owner-catalog-section') || document;
            return Array.from(sec.querySelectorAll('button')).find((b) => b.querySelector('svg.lucide-ellipsis-vertical, svg.lucide-more-vertical'));
          })()`,
          950
        );
        await findAndClick(
          desktopCdp,
          `Array.from(document.querySelectorAll('[data-testid="owner-card-menu"] button')).find((b) => /Out of Stock/i.test(b.textContent || ''))`,
          750
        );
        await clickByText(desktopCdp, '/Confirm Out of Stock/i', 'document', 0, 500);
      });

      // Beat 2: EXACT LIVE SYNC — Price RS: 1750/- & red Out of Stock badge update LIVE on Mobile!
      await runBeat(2, async () => {
        if (shared.groups[0]?.items?.[0]) {
          shared.groups[0].items[0].price = 1750;
          shared.groups[0].items[0].isOutOfStock = true;
          shared.gv++;
          notifyBothLiveSync();
        }
        await sleep(800);
        await smoothScroll(mobileCdp, 240, 950);
        await sleep(1600);
      });
    } else if (sceneId === '05_categories_sale_decor') {
      // Beat 0: Open Owner Slider -> Categories -> showcase Categories & subcategories manager -> close
      await runBeat(0, async () => {
        await openOwnerSlider();
        await sleep(500);
        await clickByText(desktopCdp, '/^Categories$/i', 'aside', 0, 1600);
        await sleep(1100);
        await closeTopDialog();
      });

      // Beat 1: Open Owner Slider -> Category Sale -> toggle Sale ON, Percent Off, All Categories -> Decorate Page -> Dashain -> close
      await runBeat(1, async () => {
        await openOwnerSlider();
        await clickByText(desktopCdp, '/Category Sale/i', 'aside', 0, 850);
        await findAndClick(
          desktopCdp,
          `(() => { const d = Array.from(document.querySelectorAll('[role="dialog"], div.fixed.inset-0')).pop(); return d?.querySelector('button[role="switch"]'); })()`,
          500
        );
        await clickByText(desktopCdp, '/Percent Off/i', 'document', 0, 450);
        await clickByText(desktopCdp, '/All Categories/i', 'document', 0, 500);
        await clickByText(desktopCdp, '/Decorate Page/i', 'document', 0, 800);
        await clickByText(desktopCdp, '/Dashain/i', 'document', 0, 800);
        await sleep(450);
        await closeTopDialog();
      });

      // Beat 2: EXACT LIVE SYNC — Dashain festive header + hanging banner + red 25% OFF sale prices burst LIVE onto Mobile!
      await runBeat(2, async () => {
        shared.settings = {
          ...shared.settings,
          isDiscountActive: false,
          categorySale: {
            active: true,
            allCategories: true,
            discountPercent: 25,
            timerValue: 5,
            timerUnit: 'days',
            startedAt: Date.now(),
            endsAt: Date.now() + 86400_000 * 5,
            themeId: 'dashain'
          },
          pageDecor: {
            themeId: 'dashain',
            activationMode: 'always',
            effectLevel: 'festive',
            customTitle: 'Happy Dashain · 25% OFF'
          }
        };
        shared.sv++;
        notifyBothLiveSync();
        await sleep(1100);
        await smoothScroll(mobileCdp, 250, 950);
        await sleep(1250);
        await smoothScroll(mobileCdp, 0, 850);
        await sleep(900);
      });
    } else if (sceneId === '06_promos_theme_backup') {
      // Beat 0: Open Owner Slider -> Promo Codes & Coupons -> type NEPAL15 -> close
      await runBeat(0, async () => {
        await openOwnerSlider();
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="menu-promo-codes"]')`, 950);
        await clearAndType(
          desktopCdp,
          `(() => { const d = Array.from(document.querySelectorAll('[role="dialog"], div.fixed.inset-0')).pop(); return d ? d.querySelector('input[placeholder*="code" i], input[type="text"]') : null; })()`,
          'NEPAL15',
          75
        );
        await sleep(1000);
        await closeTopDialog();
      });

      // Beat 1: Open Owner Slider -> Home Background -> close -> Open Owner Slider -> Colour & Backup
      await runBeat(1, async () => {
        await openOwnerSlider();
        await clickByText(desktopCdp, '/Home Background/i', 'aside', 0, 1300);
        await sleep(750);
        await closeTopDialog();
        await openOwnerSlider();
        await clickByText(desktopCdp, '/Colour & Backup|Color & Backup/i', 'aside', 0, 1400);
        await sleep(600);
      });

      // Beat 2: EXACT LIVE SYNC — Apply Midnight Emerald card theme LIVE onto Mobile, scroll to showcase, then restore cleanly!
      await runBeat(2, async () => {
        const origCardStyle = {
          cardBgColor: shared.settings.cardBgColor,
          cardTextColor: shared.settings.cardTextColor,
          cardPriceColor: shared.settings.cardPriceColor,
          cardOrderButtonColor: shared.settings.cardOrderButtonColor,
          cardOrderButtonText: shared.settings.cardOrderButtonText
        };
        shared.settings = {
          ...shared.settings,
          cardBgColor: '#0f172a',
          cardTextColor: '#f8fafc',
          cardPriceColor: '#34d399',
          cardOrderButtonColor: '#059669',
          cardOrderButtonText: 'Order Fast'
        };
        shared.sv++;
        notifyBothLiveSync();
        await sleep(1100);
        await smoothScroll(mobileCdp, 260, 900);
        await sleep(1400);
        shared.settings = { ...shared.settings, ...origCardStyle };
        shared.sv++;
        notifyBothLiveSync();
        await closeTopDialog();
        await sleep(500);
      });
    } else if (sceneId === '07_orders_blacklist_profile') {
      // Beat 0: Open Mobile My Orders & Desktop Orders -> click REAL Accept & Packing so BOTH screens update LIVE!
      await runBeat(0, async () => {
        await findAndClick(mobileCdp, `document.querySelector('[data-testid="header-cart-button"]')`, 550);
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="owner-nav-orders-desktop"]')`, 850);
        for (let w = 0; w < 20; w++) {
          const ready = await evalJs(desktopCdp, `Boolean(document.body.innerText.includes('Order Queue'))`);
          if (ready) break;
          await sleep(150);
        }
        await sleep(500);
        const clickedAccept = await clickByText(desktopCdp, '/^✓?\\s*Accept$/i', 'document', 0, 1200);
        if (!clickedAccept) {
          const acceptedIso = new Date().toISOString();
          shared.orders[0] = { ...shared.orders[0], status: 'accepted', acceptedAt: acceptedIso, updatedAt: acceptedIso };
          shared.ov++;
          notifyBothLiveSync();
          await sleep(1100);
        }
        const clickedPack = await clickByText(desktopCdp, '/^Packing$/i', 'document', 280, 1200);
        if (!clickedPack) {
          const packingIso = new Date().toISOString();
          shared.orders[0] = { ...shared.orders[0], status: 'accepted', packingAt: packingIso, updatedAt: packingIso };
          shared.ov++;
          notifyBothLiveSync();
          await sleep(1100);
        }
        await closeTopDialog();
      });

      // Beat 1: Open Owner Slider -> Blacklist & Users -> show registered customers & block controls -> close
      await runBeat(1, async () => {
        await openOwnerSlider();
        await clickByText(desktopCdp, '/Blacklist & Users/i', 'aside', 0, 1500);
        for (let w = 0; w < 20; w++) {
          const ready = await evalJs(desktopCdp, `Boolean(document.body.innerText.includes('Aarav Sharma'))`);
          if (ready) break;
          await sleep(150);
        }
        await sleep(1300);
        await closeTopDialog();
      });

      // Beat 2: Click Owner Profile at top right -> show shop details, password & emergency backup codes
      await runBeat(2, async () => {
        await findAndClick(
          desktopCdp,
          `document.querySelector('header button[aria-label*="profile" i], header button[title*="profile" i]')`,
          1500
        );
        await sleep(1300);
      });
    } else if (sceneId === '08_seo_android_display') {
      // Beat 0: Open Owner Slider -> Google SEO & Launch -> click Android Sync tab inside modal -> close -> open Owner Slider scrolled to Hide Chatbot
      await runBeat(0, async () => {
        await openOwnerSlider();
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="menu-google-seo"]')`, 1000);
        for (let w = 0; w < 20; w++) {
          const ready = await evalJs(desktopCdp, `Boolean(document.body.innerText.includes('Google SEO'))`);
          if (ready) break;
          await sleep(150);
        }
        await sleep(1100);
        await clickByText(desktopCdp, '/Android Sync/i', 'document', 0, 1250);
        await sleep(900);
        await closeTopDialog();
        await openOwnerSlider();
        await evalJs(
          desktopCdp,
          `(() => {
            const el = document.querySelector('[data-testid="hide-chatbot-toggle"]');
            if (el) el.scrollIntoView({ behavior: 'instant', block: 'center' });
          })()`
        );
        await sleep(450);
      });

      // Beat 1: EXACT LIVE SYNC — Toggle Hide Chatbot ON -> AI icon VANISHES live from Mobile!
      await runBeat(1, async () => {
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="hide-chatbot-toggle"]')`, 1500);
        await sleep(1500);
      });

      // Beat 2: EXACT LIVE SYNC — Toggle Hide Chatbot OFF -> AI icon REAPPEARS live on Mobile!
      await runBeat(2, async () => {
        await findAndClick(desktopCdp, `document.querySelector('[data-testid="hide-chatbot-toggle"]')`, 1200);
        await sleep(700);
      });

      // Beat 3: Scroll Owner Slider cleanly to TOP -> highlight exclusive Owner Guide Video card through "Thank you!"
      await runBeat(3, async () => {
        await evalJs(
          desktopCdp,
          `(() => {
            const btn = document.querySelector('[data-testid="owner-slider-guide-video-btn"]');
            if (btn) btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
            document.querySelectorAll('aside, aside *').forEach((el) => {
              if (el.scrollTop > 0) el.scrollTo({ top: 0, behavior: 'smooth' });
            });
          })()`
        );
        await sleep(850);
        await hoverEl(desktopCdp, `document.querySelector('[data-testid="owner-slider-guide-video-btn"]')`, 1700);
      });
    }

    const [lRes, rRes] = await Promise.all([
      leftRec.stopAndEncode(leftOut, targetSec, beatMarks),
      rightRec.stopAndEncode(rightOut, targetSec, beatMarks)
    ]);

    console.log(
      `[owner-rec] Beat-locked ${sceneId} (${beatMarks.length} beats) -> Desktop (${lRes.frames}f) + Mobile (${rRes.frames}f) synced to ${targetSec.toFixed(2)}s`
    );
  } finally {
    unsubDesk();
    unsubMob();
  }
}

async function run(): Promise<void> {
  fs.mkdirSync(CLIPS_DIR, { recursive: true });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const onlyArgIdx = process.argv.indexOf('--only');
  const onlySet =
    onlyArgIdx >= 0 && process.argv[onlyArgIdx + 1]
      ? new Set(process.argv[onlyArgIdx + 1].split(',').map((s) => s.trim()).filter(Boolean))
      : null;
  const force = process.argv.includes('--force');

  const timelines = loadSceneBeatTimelines();
  const targetScenes = OWNER_GUIDE_SCENES.filter((s) => !onlySet || onlySet.has(s.id));

  const deskProc = spawnChrome(DESKTOP_CDP_PORT, path.join(TMP_ROOT, 'chrome_desktop'));
  const mobProc = spawnChrome(MOBILE_CDP_PORT, path.join(TMP_ROOT, 'chrome_mobile'));

  try {
    const [deskWs, mobWs] = await Promise.all([
      waitForChrome(DESKTOP_CDP_PORT),
      waitForChrome(MOBILE_CDP_PORT)
    ]);
    const [desktopCdp, mobileCdp] = await Promise.all([connectCDP(deskWs), connectCDP(mobWs)]);

    try {
      for (const sc of targetScenes) {
        const entry = timelines[sc.id];
        await runScene(sc.id, entry.targetClipSec, entry.timeline, desktopCdp, mobileCdp, force);
      }
    } finally {
      desktopCdp.close();
      mobileCdp.close();
    }
  } finally {
    try { deskProc.kill('SIGKILL'); } catch { /* ignore */ }
    try { mobProc.kill('SIGKILL'); } catch { /* ignore */ }
  }
  console.log('[owner-rec] Batch complete!');
}

run().catch((err) => {
  console.error('[owner-rec] Fatal error:', err);
  process.exit(1);
});
