/**
 * Customer Hub Walkthrough V3 — Live Dual-Browser + Solo Manager Recorder
 * Records 100% live interactive footage directly from http://localhost:3000 via headless Chromium CDP:
 *  - Customer Scenes (Ch 01–04, 06–07): Synchronized Desktop (1280x720) + Mobile (390x844)
 *  - Manager Scene (Ch 05): SOLO Manager Orders Hub (1280x720 ONLY — no customer split screen)
 * Includes real-time DOM Visual Pointer Engine (smooth cursor, glowing tap rings, spotlight box,
 * directional pointer arrow + callout label) and shared in-memory API mock (zero DB mutation, zero real PII).
 * All temporary files stay strictly inside /tmp/guide_v3_tmp.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { GUIDE_SCENES } from './storyboard.ts';
import type { SceneAudioTimeline } from './generate_tts.ts';

const CHROME_BIN =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const BASE_URL = 'http://localhost:3000';
const DESKTOP_CDP_PORT = 9251;
const MOBILE_CDP_PORT = 9252;
const MANAGER_CDP_PORT = 9253;

const TMP_ROOT = '/tmp/guide_v3_tmp';
const CLIPS_DIR = path.join(TMP_ROOT, 'clips');
const AUDIO_DIR = path.join(TMP_ROOT, 'audio');
const SHOTS_DIR = path.join(TMP_ROOT, 'shots');
const FPS = 30;
const FADE_SEC = 0.3;
const LEAD_SILENCE = 0.25;
const TAIL_SILENCE = 0.35;

// Strictly synthetic demo shopper (zero real customer PII)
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

function loadSanitizedLiveStore(): SanitizedStore {
  const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'data/store.json'), 'utf8'));
  const s = raw.settings || {};
  // Strip any private owner/manager credentials, recovery emails, or personal phones
  const safeSettings: Record<string, any> = {
    shopName: s.shopName || 'Trend Ware Nepal',
    shopNameColor: s.shopNameColor,
    logoUrl: s.logoUrl,
    curvedTitle: s.curvedTitle,
    location: s.location || 'New Road, Kathmandu, Nepal',
    tagline: s.tagline || '',
    shopAddress: s.shopAddress || 'New Road, Kathmandu, Nepal',
    phone: '9800000000',
    whatsapp: '9800000000',
    whatsappNumber: '',
    email: 'support@trendwarenepal.demo',
    tiktokFb: '@trendwarenepal',
    defaultDeliveryPhone: '9801122334',
    deliveryDriverPhones: ['9801122334'],
    deliveryFee: Number(s.deliveryFee) || Number(s.deliveryCharge) || 150,
    deliveryCharge: Number(s.deliveryCharge) || Number(s.deliveryFee) || 150,
    freeDeliveryAbove: s.freeDeliveryAbove,
    deliveryInfo: s.deliveryInfo || 'Fast Cash on Delivery across all 77 districts of Nepal.',
    returnPolicy: s.returnPolicy || 'Easy size exchange within 3 days of delivery.',
    privacyNotice: s.privacyNotice || 'Your contact and delivery details are used solely to deliver your order safely.',
    homeTheme: s.homeTheme || 'desert',
    pageDecor: s.pageDecor,
    hideChatbot: false,
    categories: s.categories,
    categoryTree: s.categoryTree,
    customCategories: s.customCategories,
    removedCategoryIds: s.removedCategoryIds,
    categorySale: s.categorySale,
    isDiscountActive: s.isDiscountActive,
    discountPercent: s.discountPercent,
    cardBgColor: s.cardBgColor,
    cardOrderButtonColor: s.cardOrderButtonColor,
    cardOrderButtonText: s.cardOrderButtonText,
    cardPriceColor: s.cardPriceColor,
    cardTextColor: s.cardTextColor
  };
  return {
    groups: Array.isArray(raw.groups) ? raw.groups : [],
    settings: safeSettings
  };
}

function pickSampleProducts(store: SanitizedStore): any[] {
  const all: any[] = [];
  for (const g of store.groups) {
    for (const it of g.items || []) {
      if (it && !it.isOutOfStock) all.push(it);
    }
  }
  return all;
}

function buildInitialDemoOrders(store: SanitizedStore) {
  const items = pickSampleProducts(store);
  const first = items[0] || { id: 'demo-1', name: 'Classic Cotton Shirt', price: 1850, imageUrl: '' };
  const second = items[1] || first;
  const now = Date.now();
  const fee = Number(store.settings.deliveryFee) || 150;

  return [
    {
      id: 'ord-v3-done',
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
      subtotalPrice: Number(second.price) || 2100,
      totalPrice: Number(second.price) || 2100,
      deliveryCharge: fee,
      items: [
        {
          productId: second.id,
          name: second.name,
          imageUrl: second.imageUrl || second.images?.[0] || '',
          price: Number(second.price) || 2100,
          quantity: 1,
          selectedSize: 'L',
          category: second.category || 'men',
          token: 'TW-204B'
        }
      ]
    }
  ];
}

interface MockState {
  customerRole: 'guest' | 'customer';
  orders: any[];
  ov: number;
  directThreads: Record<string, any[]>;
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
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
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
    } catch {
      /* wait */
    }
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

/**
 * Dynamic Visual Pointer Engine injected into live Chromium views:
 *  - Smooth animated cursor
 *  - Glowing emerald tap rings on every click/tap
 *  - Animated Spotlight Bounding Box hugging each target control
 *  - Crisp directional Pointer Arrow + concise feature label pointing right at the target
 */
const VISUAL_POINTER_SCRIPT = `
(() => {
  if (window.__guidePointerReady) return;
  window.__guidePointerReady = true;

  const style = document.createElement('style');
  style.textContent = \`
    #__guide_cursor {
      position: fixed; top: 0; left: 0;
      width: 26px; height: 26px;
      margin-left: -13px; margin-top: -13px;
      border-radius: 9999px;
      background: rgba(16, 185, 129, 0.32);
      border: 2.5px solid #10b981;
      box-shadow: 0 0 0 5px rgba(16, 185, 129, 0.2), 0 4px 16px rgba(0,0,0,0.32);
      pointer-events: none;
      z-index: 2147483647;
      transform: translate3d(-120px, -120px, 0) scale(1);
      transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease;
      opacity: 0;
    }
    #__guide_cursor.pressing {
      transform: var(--pos) scale(0.72);
      background: rgba(16, 185, 129, 0.65);
    }
    .__guide_ripple {
      position: fixed;
      width: 24px; height: 24px;
      margin-left: -12px; margin-top: -12px;
      border-radius: 9999px;
      border: 3px solid #10b981;
      background: rgba(16, 185, 129, 0.24);
      box-shadow: 0 0 18px rgba(16, 185, 129, 0.55);
      pointer-events: none;
      z-index: 2147483646;
      animation: __guideRippleAnim 520ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }
    @keyframes __guideRippleAnim {
      0% { transform: scale(0.55); opacity: 1; }
      100% { transform: scale(3.0); opacity: 0; }
    }
    #__guide_spotlight {
      position: fixed;
      border-radius: 12px;
      border: 2.5px solid #10b981;
      background: rgba(16, 185, 129, 0.09);
      box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.22), 0 0 26px rgba(16, 185, 129, 0.45);
      pointer-events: none;
      z-index: 2147483644;
      transition: left 200ms ease, top 200ms ease, width 200ms ease, height 200ms ease, opacity 160ms ease;
      opacity: 0;
    }
    #__guide_callout {
      position: fixed;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 9px;
      background: rgba(15, 23, 42, 0.94);
      border: 1.5px solid rgba(52, 211, 153, 0.85);
      color: #f8fafc;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.01em;
      white-space: nowrap;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42), 0 0 14px rgba(16, 185, 129, 0.3);
      pointer-events: none;
      z-index: 2147483645;
      transition: left 200ms ease, top 200ms ease, opacity 160ms ease, transform 200ms ease;
      opacity: 0;
    }
    #__guide_callout .__arrow_dot {
      width: 7px; height: 7px; border-radius: 9999px;
      background: #34d399;
      box-shadow: 0 0 8px #34d399;
      flex-shrink: 0;
    }
    #__guide_callout::after {
      content: '';
      position: absolute;
      width: 10px; height: 10px;
      background: rgba(15, 23, 42, 0.94);
      border-right: 1.5px solid rgba(52, 211, 153, 0.85);
      border-bottom: 1.5px solid rgba(52, 211, 153, 0.85);
      transform: rotate(45deg);
    }
    #__guide_callout.pos-top::after {
      left: 50%; margin-left: -5px; bottom: -6px;
    }
    #__guide_callout.pos-bottom::after {
      left: 50%; margin-left: -5px; top: -6px; transform: rotate(225deg);
    }
    #__guide_hb {
      position: fixed; right: 0; bottom: 0;
      width: 2px; height: 2px;
      background: #10b981;
      pointer-events: none;
      z-index: 2147483640;
      animation: __guideHbAnim 1s linear infinite;
      will-change: opacity, transform;
    }
    @keyframes __guideHbAnim {
      0% { opacity: 0.01; transform: translate3d(0,0,0); }
      50% { opacity: 0.03; transform: translate3d(0,0,0); }
      100% { opacity: 0.01; transform: translate3d(0,0,0); }
    }
  \`;
  document.head.appendChild(style);

  const hb = document.createElement('div');
  hb.id = '__guide_hb';
  document.body.appendChild(hb);

  const spotlight = document.createElement('div');
  spotlight.id = '__guide_spotlight';
  document.body.appendChild(spotlight);

  const callout = document.createElement('div');
  callout.id = '__guide_callout';
  callout.innerHTML = '<span class="__arrow_dot"></span><span class="__label"></span>';
  document.body.appendChild(callout);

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
    setTimeout(() => dot.classList.remove('pressing'), 150);
    setTimeout(() => r.remove(), 560);
  };

  window.__guideSpotlight = (rect, label) => {
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      spotlight.style.opacity = '0';
      callout.style.opacity = '0';
      return;
    }
    const pad = 5;
    const sx = Math.max(2, rect.left - pad);
    const sy = Math.max(2, rect.top - pad);
    const sw = Math.min(window.innerWidth - sx - 2, rect.width + pad * 2);
    const sh = Math.min(window.innerHeight - sy - 2, rect.height + pad * 2);
    spotlight.style.left = Math.round(sx) + 'px';
    spotlight.style.top = Math.round(sy) + 'px';
    spotlight.style.width = Math.round(sw) + 'px';
    spotlight.style.height = Math.round(sh) + 'px';
    spotlight.style.opacity = '1';

    if (label) {
      callout.querySelector('.__label').textContent = label;
      callout.style.opacity = '1';
      const cw = callout.offsetWidth || 120;
      const ch = callout.offsetHeight || 28;
      const cx = Math.min(window.innerWidth - cw - 8, Math.max(8, rect.left + rect.width / 2 - cw / 2));
      const placeAbove = sy > ch + 18;
      const cy = placeAbove ? sy - ch - 12 : Math.min(window.innerHeight - ch - 8, sy + sh + 12);
      callout.className = placeAbove ? 'pos-top' : 'pos-bottom';
      callout.style.left = Math.round(cx) + 'px';
      callout.style.top = Math.round(cy) + 'px';
    } else {
      callout.style.opacity = '0';
    }
  };

  window.__guideClearSpotlight = () => {
    spotlight.style.opacity = '0';
    callout.style.opacity = '0';
  };
  window.__guideHideCursor = () => {
    dot.style.opacity = '0';
    window.__guideClearSpotlight();
  };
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

async function ensurePointer(cdp: CDPClient): Promise<void> {
  await evalJs(cdp, VISUAL_POINTER_SCRIPT);
}

async function clearSpotlight(cdp: CDPClient): Promise<void> {
  await evalJs(cdp, `window.__guideClearSpotlight && window.__guideClearSpotlight()`);
}

async function spotlightEl(cdp: CDPClient, finderJs: string, label: string, holdMs = 450): Promise<boolean> {
  await ensurePointer(cdp);
  const rect = await evalJs(
    cdp,
    `(() => {
      const el = (${finderJs});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    })()`
  );
  if (!rect) return false;
  await evalJs(cdp, `window.__guideSpotlight(${JSON.stringify(rect)}, ${JSON.stringify(label)})`);
  await evalJs(cdp, `window.__guideMoveTo(${rect.left + rect.width / 2}, ${rect.top + rect.height / 2})`);
  await sleep(holdMs);
  return true;
}

async function findAndClick(
  cdp: CDPClient,
  finderJs: string,
  label = '',
  pauseAfterMs = 480,
  scrollIntoView = true
): Promise<boolean> {
  await ensurePointer(cdp);
  const rect = await evalJs(
    cdp,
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
  if (label) {
    await evalJs(cdp, `window.__guideSpotlight(${JSON.stringify(rect)}, ${JSON.stringify(label)})`);
  } else {
    await evalJs(cdp, `window.__guideSpotlight(${JSON.stringify(rect)}, '')`);
  }
  await evalJs(cdp, `window.__guideMoveTo(${cx}, ${cy})`);
  await sleep(260);
  await evalJs(cdp, `window.__guideTapAt(${cx}, ${cy})`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 });
  await sleep(60);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 });
  await sleep(pauseAfterMs);
  await clearSpotlight(cdp);
  return true;
}

async function typeSlowly(cdp: CDPClient, text: string, charDelayMs = 34): Promise<void> {
  for (const ch of text) {
    await cdp.send('Input.insertText', { text: ch });
    await sleep(charDelayMs);
  }
}

async function clearAndType(
  cdp: CDPClient,
  finderJs: string,
  text: string,
  label = '',
  charDelayMs = 34
): Promise<boolean> {
  const clicked = await findAndClick(cdp, finderJs, label, 100);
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
  await sleep(60);
  await typeSlowly(cdp, text, charDelayMs);
  return true;
}

async function smoothScroll(cdp: CDPClient, targetY: number, durationMs = 580): Promise<void> {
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

async function smoothScrollContainer(
  cdp: CDPClient,
  selectorJs: string,
  targetTop: number,
  durationMs = 550
): Promise<void> {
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
    saveFrameAtIndex?: { path: string; ratio: number }
  ) => Promise<{ frames: number }>;
}

async function startLiveRecording(cdp: CDPClient, tag: string, maxW: number, maxH: number): Promise<ScreencastRecorder> {
  const framesDir = path.join(TMP_ROOT, `frames_${tag}_${Date.now()}`);
  fs.mkdirSync(framesDir, { recursive: true });
  const frames: Array<{ file: string; ts: number }> = [];
  const pendingWrites: Promise<void>[] = [];
  let idx = 0;

  const captureNow = async (forcedTs?: number) => {
    try {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 86 });
      if (shot?.data) {
        const file = path.join(framesDir, `f_${String(idx++).padStart(5, '0')}.jpg`);
        const ts = forcedTs ?? Date.now();
        frames.push({ file, ts });
        pendingWrites.push(fs.promises.writeFile(file, Buffer.from(shot.data, 'base64')).catch(() => {}));
      }
    } catch {
      /* ignore */
    }
  };

  const unsub = cdp.on('Page.screencastFrame', (params: any) => {
    // Ack IMMEDIATELY before disk I/O so Chromium's compositor keeps streaming smoothly at full 30fps!
    void cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
    try {
      const file = path.join(framesDir, `f_${String(idx++).padStart(5, '0')}.jpg`);
      const ts = params?.metadata?.timestamp ? Math.round(params.metadata.timestamp * 1000) : Date.now();
      frames.push({ file, ts: Date.now() });
      void ts;
      pendingWrites.push(fs.promises.writeFile(file, Buffer.from(params.data, 'base64')).catch(() => {}));
    } catch {
      /* ignore */
    }
  });

  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 84,
    maxWidth: maxW,
    maxHeight: maxH,
    everyNthFrame: 1
  });

  // Wait briefly for the first live screencast frame (consistent resolution with the stream)
  await sleep(120);
  if (frames.length === 0) await captureNow();

  return {
    captureNow,
    stopAndEncode: async (
      outMp4: string,
      targetSec: number,
      beatMarks: BeatMark[],
      saveFrameAtIndex?: { path: string; ratio: number }
    ) => {
      try {
        await cdp.send('Page.stopScreencast');
      } catch {
        /* ignore */
      }
      unsub();
      await Promise.all(pendingWrites);

      if (frames.length === 0) {
        await captureNow();
        await Promise.all(pendingWrites);
      }
      if (frames.length === 0) throw new Error(`No frames captured for ${tag}`);
      frames.sort((a, b) => a.ts - b.ts);

      if (saveFrameAtIndex) {
        fs.mkdirSync(path.dirname(saveFrameAtIndex.path), { recursive: true });
        const pickIdx = Math.min(frames.length - 1, Math.max(0, Math.floor(frames.length * saveFrameAtIndex.ratio)));
        fs.copyFileSync(frames[pickIdx].file, saveFrameAtIndex.path);
      }

      const lines: string[] = ['ffconcat version 1.0'];
      let lastEmittedFile = frames[0].file;

      const emitFrame = (filePath: string, durSec: number) => {
        if (durSec < 0.008) return;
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

      const firstBeatStart = beatMarks.length > 0 ? beatMarks[0].targetStartSec : 0;
      if (firstBeatStart > 0.01) emitFrame(frames[0].file, firstBeatStart);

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

        let emittedInBeat = 0;
        if (segFrames[0].ts > bm.rawStartMs + 20) {
          const leadGap = Math.max(0.012, ((segFrames[0].ts - bm.rawStartMs) / 1000) * scale);
          emitFrame(startAnchorFile, leadGap);
          emittedInBeat += leadGap;
        }

        for (let i = 0; i < segFrames.length; i++) {
          const cur = segFrames[i];
          const nextTs = i + 1 < segFrames.length ? Math.max(cur.ts + 12, segFrames[i + 1].ts) : bm.rawEndMs;
          const rawStep = Math.max(0.012, (nextTs - cur.ts) / 1000);
          let stepDur = Math.max(0.012, rawStep * scale);
          if (i === segFrames.length - 1 || emittedInBeat + stepDur > segDur - 0.012) {
            stepDur = Math.max(0.012, segDur - emittedInBeat);
          }
          emitFrame(cur.file, stepDur);
          emittedInBeat += stepDur;
          if (emittedInBeat >= segDur - 0.004) break;
        }

        if (emittedInBeat < segDur - 0.01) {
          emitFrame(segFrames[segFrames.length - 1].file, segDur - emittedInBeat);
        }

        if (b + 1 < beatMarks.length) {
          const gapSec = beatMarks[b + 1].targetStartSec - bm.targetEndSec;
          if (gapSec > 0.01) {
            emitFrame(segFrames[segFrames.length - 1].file, gapSec);
          }
        }
      }

      const lastBeatEnd = beatMarks.length > 0 ? beatMarks[beatMarks.length - 1].targetEndSec : 0;
      const tailHold = Math.max(0.05, targetSec - lastBeatEnd + 0.3);
      emitFrame(lastEmittedFile, tailHold);
      lines.push(`file '${lastEmittedFile.replace(/'/g, "'\\''")}'`);

      const concatPath = path.join(framesDir, 'list.ffconcat');
      fs.writeFileSync(concatPath, lines.join('\n'), 'utf8');

      const effectiveFps = (frames.length / Math.max(1, targetSec)).toFixed(1);
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f', 'concat',
          '-safe', '0',
          '-i', concatPath,
          '-vf', `fps=${FPS},scale=${maxW}:${maxH}:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2`,
          '-vsync', 'cfr',
          '-r', String(FPS),
          '-t', targetSec.toFixed(3),
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', '18',
          '-pix_fmt', 'yuv420p',
          '-an',
          outMp4
        ],
        { stdio: 'pipe' }
      );

      fs.rmSync(framesDir, { recursive: true, force: true });
      console.log(`[cust-rec-v3]   ${tag}: ${frames.length} real frames (~${effectiveFps} fps)`);
      return { frames: frames.length };
    }
  };
}

async function attachApiIntercept(
  cdp: CDPClient,
  store: SanitizedStore,
  state: MockState,
  sessionMode: 'customer' | 'service'
): Promise<void> {
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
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

  const sampleItems = pickSampleProducts(store);

  cdp.on('Fetch.requestPaused', async (ev) => {
    const url: string = ev.request.url;
    const method: string = ev.request.method;
    const respondJson = async (bodyObj: any, status = 200) => {
      const jsonStr = JSON.stringify(bodyObj);
      try {
        await cdp.send('Fetch.fulfillRequest', {
          requestId: ev.requestId,
          responseCode: status,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json; charset=utf-8' },
            { name: 'Cache-Control', value: 'no-store' }
          ],
          body: Buffer.from(jsonStr, 'utf8').toString('base64')
        });
      } catch {
        /* canceled */
      }
    };

    if (url.includes('/api/auth/session')) {
      if (sessionMode === 'service') {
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
      const isService = sessionMode === 'service';
      const authenticated = isService || state.customerRole === 'customer';
      const visibleOrders = isService
        ? state.orders
        : state.orders.filter((o) => o.customerNumber === DEMO_CUSTOMER.customerNumber);
      return respondJson({
        role: isService ? 'service' : 'customer',
        authenticated,
        gv: 300,
        sv: 300,
        ov: authenticated ? state.ov : -1,
        mv: authenticated ? 1 : -1,
        cv: authenticated ? 1 : -1,
        k: 'demo-k-v3',
        settings: store.settings,
        groups: store.groups,
        ...(authenticated ? { orders: visibleOrders, messages: [] } : {})
      });
    }

    if (url.includes('/api/promos/validate') || url.includes('/api/promos/check')) {
      let body: any = {};
      try {
        body = JSON.parse(ev.request.postData || '{}');
      } catch {
        /* ignore */
      }
      const subtotal = Number(body.subtotal) || 2000;
      const discountAmount = Math.round(subtotal * 0.1);
      return respondJson({
        ok: true,
        valid: true,
        code: (body.code || 'WELCOME10').toUpperCase(),
        type: 'percent',
        value: 10,
        discountAmount,
        freeDelivery: false,
        description: '10% Shopper Welcome Discount'
      });
    }

    if (url.includes('/api/orders') && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
      let parsed: any = {};
      try {
        parsed = JSON.parse(ev.request.postData || '{}');
      } catch {
        /* ignore */
      }
      const incoming = Array.isArray(parsed.orders) ? parsed.orders : parsed.order ? [parsed.order] : [];
      if (incoming.length > 0) {
        const assigned: any[] = [];
        for (let i = 0; i < incoming.length; i++) {
          const inc = incoming[i];
          const existIdx = state.orders.findIndex((o) => o.id === inc.id);
          if (existIdx >= 0) {
            state.orders[existIdx] = { ...state.orders[existIdx], ...inc, updatedAt: new Date().toISOString() };
            assigned.push(state.orders[existIdx]);
          } else {
            const newOrd = {
              ...inc,
              id: inc.id || `ord-v3-209`,
              orderNumber: 209,
              orderToken: 'TW-209A',
              customerNumber: inc.customerNumber || DEMO_CUSTOMER.customerNumber,
              customerName: inc.customerName || DEMO_CUSTOMER.name,
              phone: inc.phone || DEMO_CUSTOMER.phone,
              district: inc.district || DEMO_CUSTOMER.district,
              municipality: inc.municipality || DEMO_CUSTOMER.municipality,
              wardNo: inc.wardNo || DEMO_CUSTOMER.wardNo,
              place: inc.place || DEMO_CUSTOMER.place,
              status: inc.status || 'pending',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            };
            // Replace any previous #209 (so dual desktop+mobile placement keeps a single crisp #209)
            state.orders = [newOrd, ...state.orders.filter((o) => o.orderNumber !== 209)];
            assigned.push(newOrd);
          }
        }
        state.ov++;
        return respondJson({
          ok: true,
          ov: state.ov,
          orders: state.orders,
          order: assigned[0],
          assignedTokens: assigned.reduce((acc: any, o: any) => {
            acc[o.id] = o.orderToken;
            return acc;
          }, {})
        });
      }
      return respondJson({ ok: true, ov: state.ov, orders: state.orders });
    }

    if (url.includes('/api/direct-chat') || url.includes('/api/chat/messages') || url.includes('/api/chat/thread')) {
      if (method === 'POST') {
        let body: any = {};
        try {
          body = JSON.parse(ev.request.postData || '{}');
        } catch {
          /* ignore */
        }
        const box = body.recipient === 'owner' || body.box === 'owner' ? 'owner' : 'manager';
        const msg = {
          id: `dm-${Date.now()}`,
          sender: 'customer',
          text: body.text || 'When will order #209 arrive?',
          createdAt: new Date().toISOString()
        };
        const reply = {
          id: `dm-rep-${Date.now() + 1}`,
          sender: box,
          text: 'Namaste Aarav! Order #209 is Accepted and being packed for Kathmandu delivery today.',
          createdAt: new Date(Date.now() + 1000).toISOString()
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
      const topItem = sampleItems[0];
      return respondJson({
        ok: true,
        reply: topItem
          ? `नमस्ते! ${topItem.name} अहिले Rs. ${Number(topItem.price || 1850).toLocaleString()} मा उपलब्ध छ। साइज M र L रेडी स्टकमा छ!`
          : 'नमस्ते! हाम्रा नयाँ कलेक्सनहरू रेडी स्टकमा छन्।',
        cards: topItem
          ? [
              {
                id: topItem.id,
                name: topItem.name,
                price: Number(topItem.price) || 1850,
                imageUrl: topItem.imageUrl || topItem.images?.[0] || '',
                category: topItem.category || 'men',
                sizes: topItem.sizes || ['M', 'L', 'XL']
              }
            ]
          : []
      });
    }

    if (url.includes('/api/feedback')) {
      if (method === 'POST') return respondJson({ ok: true });
      return respondJson({
        ok: true,
        summary: { avg: 4.9, count: 16, stars: [0, 0, 0, 2, 14] },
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
            comment: 'True to size chart and very neat stitching. Loved it!',
            createdAt: new Date(Date.now() - 86400_000 * 4).toISOString()
          }
        ]
      });
    }

    if (url.includes('/api/customer') || url.includes('/api/customers')) {
      return respondJson({ ok: true, devices: [{ id: 'dev-1', label: 'Current Browser', current: true, lastSeen: new Date().toISOString() }], customer: DEMO_CUSTOMER });
    }

    if (url.includes('/api/presence')) {
      return respondJson({ ok: true, online: 14 });
    }

    try {
      await cdp.send('Fetch.continueRequest', { requestId: ev.requestId });
    } catch {
      /* ignore */
    }
  });
}

const preloadScriptIds = new WeakMap<CDPClient, string>();

async function openFreshPage(
  cdp: CDPClient,
  width: number,
  height: number,
  isMobile: boolean,
  portal: 'customer' | 'service' = 'customer',
  screen: 'welcome' | 'store' = 'store',
  seedOrders: any[] | null = null
): Promise<void> {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: isMobile ? 2 : 1,
    mobile: isMobile,
    screenWidth: width,
    screenHeight: height
  });

  const prevId = preloadScriptIds.get(cdp);
  if (prevId) {
    try {
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: prevId });
    } catch {
      /* ignore */
    }
  }

  // Pre-seed clean localStorage/sessionStorage before navigation so Customer Hub or Solo Manager Hub opens immediately
  const preloadRes = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      try {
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
            sessionStorage.setItem('np_session_token', 'demo-mgr-v3');
            localStorage.removeItem('np_current_customer_v1');
            localStorage.setItem('np_view_mgr_status', '"all"');
            localStorage.setItem('np_view_mgr_q', '""');
            localStorage.setItem('np_mgr_cols_v1', '2');
          } else {
            sessionStorage.setItem('np_session_token', 'demo-cust-v3');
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
  if (preloadRes?.identifier) {
    preloadScriptIds.set(cdp, preloadRes.identifier);
  }

  await cdp.send('Page.navigate', { url: `${BASE_URL}/` });
  await sleep(1850);
  await evalJs(cdp, `document.documentElement.classList.remove('dark');`);
  await ensurePointer(cdp);
}

async function runBeatLockedSplitScene(
  sceneId: string,
  timeline: SceneAudioTimeline,
  isLast: boolean,
  deskCdp: CDPClient,
  mobCdp: CDPClient,
  beatRunner: (beatIdx: number) => Promise<void>,
  posterSave?: { deskPath: string; mobPath: string }
): Promise<void> {
  const spokenWindowDur = timeline.totalSpeechSec + LEAD_SILENCE + TAIL_SILENCE;
  const targetClipDur = isLast ? spokenWindowDur : spokenWindowDur + FADE_SEC;

  const deskOut = path.join(CLIPS_DIR, `${sceneId}_desktop.mp4`);
  const mobOut = path.join(CLIPS_DIR, `${sceneId}_mobile.mp4`);

  // Right-size screencast dimensions to ~1.1x final render size so CDP streams smooth ~25-30fps!
  const deskRec = await startLiveRecording(deskCdp, `${sceneId}_desk`, 920, 518);
  const mobRec = await startLiveRecording(mobCdp, `${sceneId}_mob`, 360, 778);

  const beatMarks: BeatMark[] = [];
  for (let b = 0; b < timeline.beats.length; b++) {
    const bt = timeline.beats[b];
    const targetBeatMs = Math.round(Math.max(400, (bt.endSec - bt.startSec) * 1000));
    const rawStartMs = Date.now();
    await beatRunner(b);
    // Natural real-time beat pacing: keep raw span near ~90% of spoken beat duration so video never time-stretch stutters!
    const elapsedMs = Date.now() - rawStartMs;
    const padMs = Math.round(targetBeatMs * 0.88 - elapsedMs);
    if (padMs > 80) await sleep(padMs);
    const rawEndMs = Date.now();

    beatMarks.push({
      id: bt.id,
      rawStartMs,
      rawEndMs: Math.max(rawStartMs + 120, rawEndMs),
      targetStartSec: LEAD_SILENCE + bt.startSec,
      targetEndSec: LEAD_SILENCE + bt.endSec
    });
  }

  await Promise.all([
    deskRec.stopAndEncode(
      deskOut,
      targetClipDur,
      beatMarks,
      posterSave ? { path: posterSave.deskPath, ratio: 0.18 } : undefined
    ),
    mobRec.stopAndEncode(
      mobOut,
      targetClipDur,
      beatMarks,
      posterSave ? { path: posterSave.mobPath, ratio: 0.18 } : undefined
    )
  ]);

  console.log(`[cust-rec-v3] Recorded smooth split scene ${sceneId} (${targetClipDur.toFixed(2)}s)`);
}

async function runBeatLockedSoloManagerScene(
  sceneId: string,
  timeline: SceneAudioTimeline,
  mgrCdp: CDPClient,
  beatRunner: (beatIdx: number) => Promise<void>
): Promise<void> {
  const spokenWindowDur = timeline.totalSpeechSec + LEAD_SILENCE + TAIL_SILENCE;
  const targetClipDur = spokenWindowDur + FADE_SEC;
  const mgrOut = path.join(CLIPS_DIR, `${sceneId}_manager.mp4`);

  const mgrRec = await startLiveRecording(mgrCdp, `${sceneId}_mgr`, 1080, 608);

  const beatMarks: BeatMark[] = [];
  for (let b = 0; b < timeline.beats.length; b++) {
    const bt = timeline.beats[b];
    const targetBeatMs = Math.round(Math.max(400, (bt.endSec - bt.startSec) * 1000));
    const rawStartMs = Date.now();
    await beatRunner(b);
    const elapsedMs = Date.now() - rawStartMs;
    const padMs = Math.round(targetBeatMs * 0.88 - elapsedMs);
    if (padMs > 80) await sleep(padMs);
    const rawEndMs = Date.now();

    beatMarks.push({
      id: bt.id,
      rawStartMs,
      rawEndMs: Math.max(rawStartMs + 120, rawEndMs),
      targetStartSec: LEAD_SILENCE + bt.startSec,
      targetEndSec: LEAD_SILENCE + bt.endSec
    });
  }

  await mgrRec.stopAndEncode(mgrOut, targetClipDur, beatMarks);
  console.log(`[cust-rec-v3] Recorded smooth SOLO Manager scene ${sceneId} (${targetClipDur.toFixed(2)}s)`);
}

async function run(): Promise<void> {
  fs.mkdirSync(CLIPS_DIR, { recursive: true });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const beatsPath = path.join(AUDIO_DIR, 'beats_timeline.json');
  if (!fs.existsSync(beatsPath)) {
    throw new Error(`Missing ${beatsPath} — run generate_tts.ts first.`);
  }
  const beatsMap = JSON.parse(fs.readFileSync(beatsPath, 'utf8')) as Record<string, SceneAudioTimeline>;

  const store = loadSanitizedLiveStore();
  console.log(`[cust-rec-v3] Loaded sanitized live store "${store.settings.shopName}" (${store.groups.length} groups)`);

  const state: MockState = {
    customerRole: 'guest',
    orders: buildInitialDemoOrders(store),
    ov: 300,
    directThreads: {
      owner: [
        {
          id: 'dm-init-o',
          sender: 'owner',
          text: 'Namaste Aarav! Welcome to Trend Ware Nepal. Reach out anytime!',
          createdAt: new Date(Date.now() - 3600_000 * 6).toISOString()
        }
      ],
      manager: [
        {
          id: 'dm-init-m',
          sender: 'manager',
          text: 'Hello Aarav! Let us know if you have any delivery or size questions.',
          createdAt: new Date(Date.now() - 3600_000).toISOString()
        }
      ]
    }
  };

  const spawnChrome = (port: number, w: number, h: number, tag: string): ChildProcess => {
    const profileDir = path.join(TMP_ROOT, `prof_${tag}_${Date.now()}`);
    fs.mkdirSync(profileDir, { recursive: true });
    return spawn(
      CHROME_BIN,
      [
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profileDir}`,
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        `--window-size=${w},${h}`,
        'about:blank'
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    );
  };

  const deskChrome = spawnChrome(DESKTOP_CDP_PORT, 1280, 720, 'desk');
  const mobChrome = spawnChrome(MOBILE_CDP_PORT, 390, 844, 'mob');
  const mgrChrome = spawnChrome(MANAGER_CDP_PORT, 1280, 720, 'mgr');

  let deskCdp: CDPClient | null = null;
  let mobCdp: CDPClient | null = null;
  let mgrCdp: CDPClient | null = null;

  try {
    const [deskWs, mobWs, mgrWs] = await Promise.all([
      waitForChrome(DESKTOP_CDP_PORT),
      waitForChrome(MOBILE_CDP_PORT),
      waitForChrome(MANAGER_CDP_PORT)
    ]);
    [deskCdp, mobCdp, mgrCdp] = await Promise.all([connectCDP(deskWs), connectCDP(mobWs), connectCDP(mgrWs)]);
    await Promise.all([
      attachApiIntercept(deskCdp, store, state, 'customer'),
      attachApiIntercept(mobCdp, store, state, 'customer'),
      attachApiIntercept(mgrCdp, store, state, 'service')
    ]);

    const scenes = GUIDE_SCENES;

    // ===== SCENE 01: HOMEPAGE, SIGN IN & REGISTER (SPLIT) =====
    state.customerRole = 'guest';
    await Promise.all([
      openFreshPage(deskCdp, 1280, 720, false, 'customer', 'welcome'),
      openFreshPage(mobCdp, 390, 844, true, 'customer', 'welcome')
    ]);
    await runBeatLockedSplitScene(
      scenes[0].id,
      beatsMap[scenes[0].id],
      false,
      deskCdp,
      mobCdp,
      async (b) => {
        if (b === 0) {
          await Promise.all([smoothScroll(deskCdp!, 240, 620), smoothScroll(mobCdp!, 200, 620)]);
          await sleep(300);
          await Promise.all([smoothScroll(deskCdp!, 0, 500), smoothScroll(mobCdp!, 0, 500)]);
          const signInFinder = `Array.from(document.querySelectorAll('button')).find(b => /sign in|login/i.test(b.textContent || ''))`;
          await Promise.all([
            spotlightEl(deskCdp!, signInFinder, 'Sign In', 420),
            spotlightEl(mobCdp!, signInFinder, 'Sign In', 420)
          ]);
        } else if (b === 1) {
          const signInFinder = `Array.from(document.querySelectorAll('button')).find(b => /sign in|login/i.test(b.textContent || ''))`;
          await Promise.all([
            findAndClick(deskCdp!, signInFinder, 'Sign In', 420, false),
            findAndClick(mobCdp!, signInFinder, 'Sign In', 420, false)
          ]);
          const idInput = `document.querySelector('input[placeholder*="mobile" i], input[placeholder*="email" i]')`;
          await Promise.all([
            clearAndType(deskCdp!, idInput, '9800001234', 'Mobile or Email', 28),
            clearAndType(mobCdp!, idInput, '9800001234', 'Mobile or Email', 28)
          ]);
          const pinInput = `document.querySelector('input[type="password"], input[placeholder*="pin" i]')`;
          await Promise.all([
            clearAndType(deskCdp!, pinInput, '1234', '4-Digit PIN', 40),
            clearAndType(mobCdp!, pinInput, '1234', '4-Digit PIN', 40)
          ]);
          await sleep(280);
        } else {
          const createTab = `Array.from(document.querySelectorAll('button')).find(b => /create account|register|sign up/i.test(b.textContent || ''))`;
          await Promise.all([
            findAndClick(deskCdp!, createTab, 'Create Account', 420, false),
            findAndClick(mobCdp!, createTab, 'Create Account', 420, false)
          ]);
          const nameInput = `document.querySelector('input[placeholder*="Full name" i], input[placeholder*="name" i]')`;
          await Promise.all([
            clearAndType(deskCdp!, nameInput, 'Aarav Sharma', 'Full Name', 26),
            clearAndType(mobCdp!, nameInput, 'Aarav Sharma', 'Full Name', 26)
          ]);
          await Promise.all([
            smoothScrollContainer(deskCdp!, `document.querySelector('[role="dialog"] .overflow-y-auto, .overflow-y-auto')`, 320, 550),
            smoothScrollContainer(mobCdp!, `document.querySelector('[role="dialog"] .overflow-y-auto, .overflow-y-auto')`, 360, 550)
          ]);
          const backSignIn = `Array.from(document.querySelectorAll('button')).find(b => /already have an account|back to sign in/i.test(b.textContent || ''))`;
          await Promise.all([
            spotlightEl(deskCdp!, backSignIn, 'Back to Sign In', 420),
            spotlightEl(mobCdp!, backSignIn, 'Back to Sign In', 420)
          ]);
        }
      }
    );

    // ===== SCENE 02: STOREFRONT, SEARCH, FILTERS & 1-4 GRID (SPLIT) =====
    state.customerRole = 'customer';
    await Promise.all([
      openFreshPage(deskCdp, 1280, 720, false, 'customer', 'store'),
      openFreshPage(mobCdp, 390, 844, true, 'customer', 'store')
    ]);
    await sleep(450);
    await runBeatLockedSplitScene(
      scenes[1].id,
      beatsMap[scenes[1].id],
      false,
      deskCdp,
      mobCdp,
      async (b) => {
        if (b === 0) {
          await Promise.all([
            spotlightEl(deskCdp!, `document.querySelector('[data-testid="cust-header-message-box-btn"]')`, 'Message Box', 360),
            spotlightEl(mobCdp!, `document.querySelector('[data-testid="cust-header-message-box-btn"]')`, 'Message Box', 360)
          ]);
          await Promise.all([
            findAndClick(deskCdp!, `document.querySelector('[data-testid="cust-cols-btn-3"]')`, '3-Col Grid', 400, false),
            findAndClick(mobCdp!, `document.querySelector('[data-testid="cust-cols-btn-3"]')`, '3-Col Grid', 400, false)
          ]);
          await Promise.all([smoothScroll(deskCdp!, 220, 500), smoothScroll(mobCdp!, 240, 500)]);
          await Promise.all([
            findAndClick(deskCdp!, `document.querySelector('[data-testid="cust-cols-btn-2"]')`, '2-Col Grid', 380, false),
            findAndClick(mobCdp!, `document.querySelector('[data-testid="cust-cols-btn-2"]')`, '2-Col Grid', 380, false)
          ]);
        } else if (b === 1) {
          await Promise.all([smoothScroll(deskCdp!, 0, 380), smoothScroll(mobCdp!, 0, 380)]);
          const searchFinder = `document.querySelector('input[placeholder*="Search" i]')`;
          await Promise.all([
            clearAndType(deskCdp!, searchFinder, 'shirt', 'Live Search', 42),
            clearAndType(mobCdp!, searchFinder, 'shirt', 'Live Search', 42)
          ]);
          const voiceBtn = `document.querySelector('button[aria-label*="voice" i], button[title*="voice" i]')`;
          await Promise.all([
            spotlightEl(deskCdp!, voiceBtn, 'Voice Search', 380),
            spotlightEl(mobCdp!, voiceBtn, 'Voice Search', 380)
          ]);
          const clearFinder = `document.querySelector('button[aria-label*="Clear" i]')`;
          await Promise.all([
            findAndClick(deskCdp!, clearFinder, 'Clear', 300, false),
            findAndClick(mobCdp!, clearFinder, 'Clear', 300, false)
          ]);
        } else {
          const filterFinder = `Array.from(document.querySelectorAll('button')).find(b => /filter/i.test(b.textContent || '') || /filter/i.test(b.getAttribute('aria-label') || ''))`;
          await Promise.all([
            findAndClick(deskCdp!, filterFinder, 'Filters', 550, false),
            findAndClick(mobCdp!, filterFinder, 'Filters', 550, false)
          ]);
          await sleep(450);
          await Promise.all([
            deskCdp!.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' }),
            mobCdp!.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
          ]);
          await sleep(250);
        }
      },
      {
        deskPath: path.join(SHOTS_DIR, 'poster_v3_desktop.jpg'),
        mobPath: path.join(SHOTS_DIR, 'poster_v3_mobile.jpg')
      }
    );

    // ===== SCENE 03: FULL-SCREEN VIEW, ZOOM, WISHLIST & BACK BUTTON (SPLIT) =====
    await Promise.all([
      openFreshPage(deskCdp, 1280, 720, false, 'customer', 'store'),
      openFreshPage(mobCdp, 390, 844, true, 'customer', 'store')
    ]);
    await Promise.all([smoothScroll(deskCdp, 260, 320), smoothScroll(mobCdp, 260, 320)]);
    await runBeatLockedSplitScene(
      scenes[2].id,
      beatsMap[scenes[2].id],
      false,
      deskCdp,
      mobCdp,
      async (b) => {
        if (b === 0) {
          const fullBtnFinder = `document.querySelector('[data-testid="customer-product-grid"] [data-product-card-id] img') || document.querySelector('[data-testid="customer-product-grid"] img')`;
          await Promise.all([
            findAndClick(deskCdp!, fullBtnFinder, 'Open Gallery', 520, true),
            findAndClick(mobCdp!, fullBtnFinder, 'Open Gallery', 520, true)
          ]);
          const expandBtn = `document.querySelector('[data-testid="zoom-modal-full-view-btn"]')`;
          await Promise.all([
            findAndClick(deskCdp!, expandBtn, 'Full-Screen View', 620, false),
            findAndClick(mobCdp!, expandBtn, 'Full-Screen View', 620, false)
          ]);
        } else if (b === 1) {
          await Promise.all([
            findAndClick(deskCdp!, `document.querySelector('[data-testid="product-full-view-modal"] button[aria-label="Zoom in"]')`, 'Zoom In', 450, false),
            findAndClick(mobCdp!, `document.querySelector('[data-testid="product-full-view-modal"] button[aria-label="Zoom in"]')`, 'Zoom In', 450, false)
          ]);
          await Promise.all([
            findAndClick(deskCdp!, `document.querySelector('[data-testid="product-full-view-modal"] button[aria-label="Reset zoom"]')`, 'Reset Zoom', 350, false),
            findAndClick(mobCdp!, `document.querySelector('[data-testid="product-full-view-modal"] button[aria-label="Reset zoom"]')`, 'Reset Zoom', 350, false)
          ]);
          await Promise.all([
            smoothScrollContainer(deskCdp!, `document.querySelector('[data-testid="product-full-view-modal"] .overflow-y-auto')`, 260, 520),
            smoothScrollContainer(mobCdp!, `document.querySelector('[data-testid="product-full-view-modal"] .overflow-y-auto')`, 320, 520)
          ]);
          await sleep(250);
        } else {
          await Promise.all([
            findAndClick(deskCdp!, `document.querySelector('[data-testid="full-view-fav-btn"]')`, 'Save Wishlist', 520, false),
            findAndClick(mobCdp!, `document.querySelector('[data-testid="full-view-fav-btn"]')`, 'Save Wishlist', 520, false)
          ]);
          const backBtn = `document.querySelector('[data-testid="full-view-back-btn"]') || document.querySelector('[data-testid="full-view-close-btn"]')`;
          await Promise.all([
            findAndClick(deskCdp!, backBtn, 'Back Button', 480, false),
            findAndClick(mobCdp!, backBtn, 'Back Button', 480, false)
          ]);
        }
      }
    );

    // ===== SCENE 04: CUSTOMER PLACES LIVE ORDER #209 (SPLIT) =====
    await Promise.all([
      openFreshPage(deskCdp, 1280, 720, false, 'customer'),
      openFreshPage(mobCdp, 390, 844, true, 'customer')
    ]);
    await Promise.all([smoothScroll(deskCdp, 260, 320), smoothScroll(mobCdp, 260, 320)]);
    await runBeatLockedSplitScene(
      scenes[3].id,
      beatsMap[scenes[3].id],
      false,
      deskCdp,
      mobCdp,
      async (b) => {
        if (b === 0) {
          const orderBtnFinder = `Array.from(document.querySelectorAll('[data-testid="customer-product-grid"] button')).find(b => /order/i.test((b.textContent || '').trim()) && !b.disabled)`;
          await Promise.all([
            findAndClick(deskCdp!, orderBtnFinder, 'Order Now', 520, true),
            findAndClick(mobCdp!, orderBtnFinder, 'Order Now', 520, true)
          ]);
          const sizeBtn = `document.querySelector('[aria-label="Select your size"] button')`;
          await Promise.all([
            findAndClick(deskCdp!, sizeBtn, 'Select Size', 340, false),
            findAndClick(mobCdp!, sizeBtn, 'Select Size', 340, false)
          ]);
          const incQty = `document.querySelector('button[aria-label="Increase quantity"]')`;
          await Promise.all([
            findAndClick(deskCdp!, incQty, 'Quantity', 340, false),
            findAndClick(mobCdp!, incQty, 'Quantity', 340, false)
          ]);
        } else if (b === 1) {
          const promoToggle = `document.querySelector('[data-testid="checkout-promo-toggle"]')`;
          await Promise.all([
            findAndClick(deskCdp!, promoToggle, 'Promo Code', 280, true),
            findAndClick(mobCdp!, promoToggle, 'Promo Code', 280, true)
          ]);
          const promoInput = `document.querySelector('[data-testid="checkout-promo-input"]')`;
          await Promise.all([
            clearAndType(deskCdp!, promoInput, 'WELCOME10', 'WELCOME10', 30),
            clearAndType(mobCdp!, promoInput, 'WELCOME10', 'WELCOME10', 30)
          ]);
          const promoApply = `document.querySelector('[data-testid="checkout-promo-apply"]')`;
          await Promise.all([
            findAndClick(deskCdp!, promoApply, 'Apply Promo', 460, false),
            findAndClick(mobCdp!, promoApply, 'Apply Promo', 460, false)
          ]);
          await Promise.all([
            spotlightEl(deskCdp!, `document.querySelector('[data-testid="checkout-address-preview"]')`, 'Saved Address', 400),
            spotlightEl(mobCdp!, `document.querySelector('[data-testid="checkout-address-preview"]')`, 'Saved Address', 400)
          ]);
        } else {
          const confirmBtn = `document.querySelector('[data-testid="confirm-order-btn"]')`;
          await Promise.all([
            findAndClick(deskCdp!, confirmBtn, 'Confirm Order', 850, true),
            findAndClick(mobCdp!, confirmBtn, 'Confirm Order', 850, true)
          ]);
          await sleep(450);
        }
      }
    );

    // Ensure Order #209 (plus 1 clean extra demo pending order for a rich grid) exists in shared MockState
    const sampleItemsList = pickSampleProducts(store);
    const sample1 = sampleItemsList[0] || { id: 'demo-1', name: 'Classic Cotton Shirt', price: 888, imageUrl: '' };
    const sample2 = sampleItemsList[3] || sampleItemsList[1] || sample1;
    if (!state.orders.some((o) => o.orderNumber === 209)) {
      state.orders.unshift({
        id: 'ord-v3-209',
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
        updatedAt: new Date().toISOString(),
        subtotalPrice: (Number(sample1.price) || 888) * 2,
        totalPrice: (Number(sample1.price) || 888) * 2,
        deliveryCharge: Number(store.settings.deliveryFee) || 150,
        items: [
          {
            productId: sample1.id,
            name: sample1.name,
            imageUrl: sample1.imageUrl || sample1.images?.[0] || '',
            price: Number(sample1.price) || 888,
            quantity: 2,
            selectedSize: 'M',
            category: sample1.category || 'men',
            token: 'TW-209A'
          }
        ]
      });
    } else {
      state.orders = state.orders.map((o) =>
        o.orderNumber === 209 ? { ...o, status: 'pending', updatedAt: new Date().toISOString() } : o
      );
    }
    if (!state.orders.some((o) => o.orderNumber === 208)) {
      state.orders.push({
        id: 'ord-v3-208',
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
        createdAt: new Date(Date.now() - 18 * 60_000).toISOString(),
        updatedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
        subtotalPrice: Number(sample2.price) || 1500,
        totalPrice: Number(sample2.price) || 1500,
        deliveryCharge: Number(store.settings.deliveryFee) || 150,
        items: [
          {
            productId: sample2.id,
            name: sample2.name,
            imageUrl: sample2.imageUrl || sample2.images?.[0] || '',
            price: Number(sample2.price) || 1500,
            quantity: 1,
            selectedSize: 'Free Size',
            category: sample2.category || 'accessories',
            token: 'TW-208C'
          }
        ]
      });
    }
    state.ov++;

    // ===== SCENE 05: SOLO MANAGER VIEWS & CONFIRMS ORDER #209 (MANAGER ONLY!) =====
    await openFreshPage(mgrCdp, 1280, 720, false, 'service', 'store', state.orders);
    await sleep(600);
    const mgrCheck = await evalJs(mgrCdp, `({ hasGrid: Boolean(document.querySelector('[data-testid="mgr-orders-grid"]')), cards: document.querySelectorAll('[data-testid^="mgr-batch-card-"]').length })`);
    console.log('[cust-rec-v3] Solo Manager Orders Hub ready:', JSON.stringify(mgrCheck));
    await runBeatLockedSoloManagerScene(scenes[4].id, beatsMap[scenes[4].id], mgrCdp, async (b) => {
      if (b === 0) {
        const orderCardFinder = `Array.from(document.querySelectorAll('[data-testid^="mgr-batch-card-"]')).find(el => /#?209|Aarav/i.test(el.textContent || '')) || document.querySelector('[data-testid="mgr-batch-card-0"]')`;
        await spotlightEl(mgrCdp!, orderCardFinder, 'New Order #209', 900);
      } else if (b === 1) {
        const orderCardFinder = `Array.from(document.querySelectorAll('[data-testid^="mgr-batch-card-"]')).find(el => /#?209|Aarav/i.test(el.textContent || '')) || document.querySelector('[data-testid="mgr-batch-card-0"]')`;
        await findAndClick(mgrCdp!, orderCardFinder, 'Open Order #209', 650, true);
        await spotlightEl(mgrCdp!, `document.querySelector('[data-testid="mgr-order-total"]')`, 'Verify COD Total', 650);
      } else {
        const acceptBtn = `Array.from(document.querySelectorAll('button')).find(b => /^accept(\\s+all\\s*\\(\\d+\\))?$/i.test((b.textContent || '').trim()) && b.offsetParent !== null)`;
        const clickedAccept = await findAndClick(mgrCdp!, acceptBtn, 'Accept Order', 520, true);
        const confirmAcceptBtn = `Array.from(document.querySelectorAll('[role="dialog"][aria-label="Confirm"] button')).find(b => /yes, accept/i.test((b.textContent || '').trim()))`;
        const clickedConfirm = await findAndClick(mgrCdp!, confirmAcceptBtn, 'Yes, Accept', 750, false);
        console.log('[cust-rec-v3] Solo Manager Accept clicks:', { clickedAccept, clickedConfirm });
        await sleep(550);
      }
    });

    // Guarantee Order #209 reflects accepted status in shared state for Customer Bag sync
    state.orders = state.orders.map((o) =>
      o.orderNumber === 209
        ? { ...o, status: 'accepted', acceptedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
        : o
    );
    state.ov++;
    const custVisibleOrders = state.orders.filter((o) => o.customerNumber === DEMO_CUSTOMER.customerNumber);

    // ===== SCENE 06: LIVE BAG TRACKING, REVIEWS, MESSAGE BOX & AI ASSISTANT (SPLIT) =====
    await Promise.all([
      openFreshPage(deskCdp, 1280, 720, false, 'customer', 'store', custVisibleOrders),
      openFreshPage(mobCdp, 390, 844, true, 'customer', 'store', custVisibleOrders)
    ]);
    await runBeatLockedSplitScene(
      scenes[5].id,
      beatsMap[scenes[5].id],
      false,
      deskCdp,
      mobCdp,
      async (b) => {
        if (b === 0) {
          const bagBtn = `document.querySelector('[data-testid="header-cart-button"]')`;
          await Promise.all([
            findAndClick(deskCdp!, bagBtn, 'Orders Bag', 650, false),
            findAndClick(mobCdp!, bagBtn, 'Orders Bag', 650, false)
          ]);
          const doneTab = `Array.from(document.querySelectorAll('[aria-label="My Bag and Orders"] button')).find(b => /completed|delivered/i.test(b.textContent || ''))`;
          await Promise.all([
            findAndClick(deskCdp!, doneTab, 'Completed & Rate', 480, false),
            findAndClick(mobCdp!, doneTab, 'Completed & Rate', 480, false)
          ]);
          const rateBtn = `document.querySelector('[data-testid="order-item-rate"]')`;
          await Promise.all([
            spotlightEl(deskCdp!, rateBtn, 'Rate Product', 380),
            spotlightEl(mobCdp!, rateBtn, 'Rate Product', 380)
          ]);
          await Promise.all([
            deskCdp!.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' }),
            mobCdp!.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
          ]);
          await sleep(250);
        } else if (b === 1) {
          const msgBtn = `document.querySelector('[data-testid="cust-header-message-box-btn"]')`;
          await Promise.all([
            findAndClick(deskCdp!, msgBtn, 'Message Box', 520, false),
            findAndClick(mobCdp!, msgBtn, 'Message Box', 520, false)
          ]);
          const mgrTab = `document.querySelector('[data-testid="customer-chat-profile-manager"]')`;
          await Promise.all([
            findAndClick(deskCdp!, mgrTab, 'Manager Chat', 360, false),
            findAndClick(mobCdp!, mgrTab, 'Manager Chat', 360, false)
          ]);
          const dmInput = `document.querySelector('[data-testid="customer-chat-input"]')`;
          await Promise.all([
            clearAndType(deskCdp!, dmInput, 'When will #209 arrive?', 'Type Message', 26),
            clearAndType(mobCdp!, dmInput, 'When will #209 arrive?', 'Type Message', 26)
          ]);
          const dmSend = `document.querySelector('[data-testid="customer-chat-send"]')`;
          await Promise.all([
            findAndClick(deskCdp!, dmSend, 'Send', 620, false),
            findAndClick(mobCdp!, dmSend, 'Send', 620, false)
          ]);
          const closeDm = `document.querySelector('button[aria-label="Close message box"]')`;
          await Promise.all([
            findAndClick(deskCdp!, closeDm, '', 260, false),
            findAndClick(mobCdp!, closeDm, '', 260, false)
          ]);
        } else {
          const aiBar = `document.querySelector('button[aria-label*="AI shopping assistant"]') || document.querySelector('[data-testid="chatbot-floating-bar"]')`;
          await Promise.all([
            findAndClick(deskCdp!, aiBar, 'Ask AI', 520, false),
            findAndClick(mobCdp!, aiBar, 'Ask AI', 520, false)
          ]);
          const aiInput = `document.querySelector('[aria-label="AI shopping assistant"] input, [aria-label="AI shopping assistant"] textarea')`;
          await Promise.all([
            clearAndType(deskCdp!, aiInput, 'Best shirt under Rs 2500?', 'Ask in EN/NE', 24),
            clearAndType(mobCdp!, aiInput, 'Best shirt under Rs 2500?', 'Ask in EN/NE', 24)
          ]);
          const aiSend = `document.querySelector('[aria-label="AI shopping assistant"] button[aria-label="Send message"]')`;
          await Promise.all([
            findAndClick(deskCdp!, aiSend, 'Send', 720, false),
            findAndClick(mobCdp!, aiSend, 'Send', 720, false)
          ]);
          const minAi = `document.querySelector('button[aria-label="Minimize chat"]')`;
          await Promise.all([
            findAndClick(deskCdp!, minAi, 'Minimize', 350, false),
            findAndClick(mobCdp!, minAi, 'Minimize', 350, false)
          ]);
          // Live swipe-right gesture on Mobile to tuck floating Ask AI bar into screen edge!
          const barRect = await evalJs(
            mobCdp!,
            `(() => {
              const el = document.querySelector('[data-testid="chatbot-floating-bar"]');
              if (!el) return null;
              const r = el.getBoundingClientRect();
              return { left: r.left, top: r.top, width: r.width, height: r.height };
            })()`
          );
          if (barRect) {
            await evalJs(mobCdp!, `window.__guideSpotlight(${JSON.stringify(barRect)}, 'Swipe Right to Hide')`);
            const sx = barRect.left + barRect.width * 0.35;
            const sy = barRect.top + barRect.height / 2;
            await evalJs(mobCdp!, `window.__guideMoveTo(${sx}, ${sy})`);
            await mobCdp!.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', clickCount: 1 });
            for (let step = 1; step <= 8; step++) {
              const nx = sx + step * 18;
              await mobCdp!.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: nx, y: sy, buttons: 1 });
              await evalJs(mobCdp!, `window.__guideMoveTo(${nx}, ${sy})`);
              await sleep(25);
            }
            await mobCdp!.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sx + 144, y: sy, button: 'left', clickCount: 1 });
            await clearSpotlight(mobCdp!);
            await sleep(450);
          }
        }
      }
    );

    // ===== SCENE 07: ACCOUNT SECTION, SLIDE MENU & THEME (SPLIT) =====
    await Promise.all([
      openFreshPage(deskCdp, 1280, 720, false, 'customer', 'store'),
      openFreshPage(mobCdp, 390, 844, true, 'customer', 'store')
    ]);
    await runBeatLockedSplitScene(
      scenes[6].id,
      beatsMap[scenes[6].id],
      true,
      deskCdp,
      mobCdp,
      async (b) => {
        if (b === 0) {
          const acctBtn = `document.querySelector('button[aria-label="Customer Profile"]')`;
          await Promise.all([
            findAndClick(deskCdp!, acctBtn, 'Account', 520, false),
            findAndClick(mobCdp!, acctBtn, 'Account', 520, false)
          ]);
          const editTab = `Array.from(document.querySelectorAll('[aria-label="Profile sections"] button, button')).find(b => /^edit(\\s+details)?$/i.test((b.textContent || '').trim()))`;
          await Promise.all([
            findAndClick(deskCdp!, editTab, 'Edit Details', 420, false),
            findAndClick(mobCdp!, editTab, 'Edit Details', 420, false)
          ]);
          const secTab = `Array.from(document.querySelectorAll('[aria-label="Profile sections"] button, button')).find(b => /^security$/i.test((b.textContent || '').trim()))`;
          await Promise.all([
            findAndClick(deskCdp!, secTab, 'Security', 460, false),
            findAndClick(mobCdp!, secTab, 'Security', 460, false)
          ]);
          const closeProf = `document.querySelector('button[aria-label="Close Profile"]')`;
          await Promise.all([
            findAndClick(deskCdp!, closeProf, '', 260, false),
            findAndClick(mobCdp!, closeProf, '', 260, false)
          ]);
        } else if (b === 1) {
          const menuBtn = `document.querySelector('button[aria-label="Open Navigation Menu"]')`;
          await Promise.all([
            findAndClick(deskCdp!, menuBtn, 'Slide Menu', 560, false),
            findAndClick(mobCdp!, menuBtn, 'Slide Menu', 560, false)
          ]);
          const policyBtn = `Array.from(document.querySelectorAll('[aria-label="Navigation Drawer"] button, aside button')).find(b => /policies|delivery & returns/i.test(b.textContent || ''))`;
          await Promise.all([
            findAndClick(deskCdp!, policyBtn, 'Shop Policies', 520, true),
            findAndClick(mobCdp!, policyBtn, 'Shop Policies', 520, true)
          ]);
          const backMenu = `Array.from(document.querySelectorAll('[aria-label="Navigation Drawer"] button, aside button')).find(b => /back to menu/i.test(b.textContent || ''))`;
          await Promise.all([
            findAndClick(deskCdp!, backMenu, 'Back to Menu', 450, false),
            findAndClick(mobCdp!, backMenu, 'Back to Menu', 450, false)
          ]);
        } else {
          const darkBtn = `document.querySelector('button[aria-label="Switch to dark mode"]') || Array.from(document.querySelectorAll('[aria-label="Navigation Drawer"] button')).find(b => /^dark$/i.test((b.textContent || '').trim()))`;
          await Promise.all([
            findAndClick(deskCdp!, darkBtn, 'Dark Mode', 620, false),
            findAndClick(mobCdp!, darkBtn, 'Dark Mode', 620, false)
          ]);
          const lightBtn = `document.querySelector('button[aria-label="Switch to light mode"]') || Array.from(document.querySelectorAll('[aria-label="Navigation Drawer"] button')).find(b => /^light$/i.test((b.textContent || '').trim()))`;
          await Promise.all([
            findAndClick(deskCdp!, lightBtn, 'Light Mode', 420, false),
            findAndClick(mobCdp!, lightBtn, 'Light Mode', 420, false)
          ]);
          const closeMenu = `document.querySelector('button[aria-label="Close Menu"]')`;
          await Promise.all([
            findAndClick(deskCdp!, closeMenu, '', 320, false),
            findAndClick(mobCdp!, closeMenu, '', 320, false)
          ]);
          await Promise.all([smoothScroll(deskCdp!, 280, 680), smoothScroll(mobCdp!, 280, 680)]);
          await sleep(300);
        }
      }
    );

    console.log('[cust-rec-v3] ALL 7 live scenes (6 Customer Split + 1 Solo Manager) recorded cleanly!');
  } finally {
    deskCdp?.close();
    mobCdp?.close();
    mgrCdp?.close();
    for (const proc of [deskChrome, mobChrome, mgrChrome]) {
      try {
        proc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }
  }
}

run().catch((err) => {
  console.error('[cust-rec-v3] Fatal error:', err);
  process.exit(1);
});
