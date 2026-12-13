/**
 * Records authentic, live interactive video clips from the running app at http://localhost:3000
 * using headless Chromium over CDP (Page.startScreencast + live DOM cursor/ripple + real clicks,
 * typing, scrolling, swiping, and state changes — zero database mutation, zero real PII).
 *
 * Usage:
 *   npx tsx scripts/guide/record_live_clips.ts --group 1
 *   npx tsx scripts/guide/record_live_clips.ts --only welcome_mobile,auth_register_mobile --force
 *   npx tsx scripts/guide/record_live_clips.ts
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CHROME_BIN =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const BASE_URL = 'http://localhost:3000';
const CDP_PORT = 9231;
const CLIPS_DIR = path.resolve(process.cwd(), '.guide_tmp/clips');
const SHOTS_DIR = path.resolve(process.cwd(), '.guide_tmp/shots');
const FPS = 30;

// Exact clip durations synced to the 14-scene Nepali voiceover timeline (+0.35s xfade overlap on non-last scenes)
export const SCENE_CLIP_DURATIONS = {
  '01a_welcome': 17.77,
  '01b_auth': 20.42,
  '02a_home': 20.66,
  '02b_search_categories': 22.12,
  '03a_product_zoom': 18.77,
  '03b_combo_sizes': 16.18,
  '04a_order_modal': 24.32,
  '04b_order_placed': 16.57,
  '05a_manager_flow': 20.91,
  '06a_my_orders': 20.73,
  '06b_tracking_review': 15.49,
  '07a_ai_assistant': 16.53,
  '07b_menu_tools': 20.14,
  '07c_closing': 15.14
} as const;

interface StoreSnapshot {
  groups: any[];
  settings: Record<string, any>;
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
  createdAt: new Date(Date.now() - 86400_000 * 5).toISOString()
};

function loadSanitizedLiveStore(): StoreSnapshot {
  const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'data/store.json'), 'utf8'));
  const s = raw.settings || {};
  // Preserve storefront visuals & categories while strictly excluding all credentials, emails, and private numbers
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
    cardTextColor: s.cardTextColor,
    whatsappNumber: ''
  };
  return {
    groups: Array.isArray(raw.groups) ? raw.groups : [],
    settings: safeSettings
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
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForChrome(port: number): Promise<string> {
  for (let i = 0; i < 40; i++) {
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
  throw new Error('Timed out waiting for headless Chromium CDP');
}

async function connectCDP(wsUrl: string): Promise<CDPClient> {
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', (e) => reject(e));
  });
  return new CDPClient(ws);
}

interface CaptureState {
  role: 'guest' | 'customer' | 'service';
  orders: any[];
  ov: number;
}

function buildDemoOrder(
  store: StoreSnapshot,
  status: 'pending' | 'accepted' | 'out_for_delivery' | 'completed',
  idSuffix: string,
  token: string,
  extra: Record<string, any> = {}
) {
  let targetItem: any = null;
  for (const g of store.groups) {
    for (const it of g.items || []) {
      if (String(it.name || '').toLowerCase().includes('multi venus')) {
        targetItem = it;
        break;
      }
    }
    if (targetItem) break;
  }
  if (!targetItem) {
    targetItem = store.groups[0]?.items?.[0] || {
      id: 'demo-item',
      name: 'Multi Venus shirts',
      price: 2000,
      image: ''
    };
  }
  const now = Date.now();
  const createdAt = new Date(now - (status === 'completed' ? 86400_000 : 1200_000)).toISOString();
  const unitPrice = Number(targetItem.price) || 2000;
  const deliveryFee = Number(store.settings.deliveryFee) || Number(store.settings.deliveryCharge) || 150;
  return {
    id: `ord-guide-${idSuffix}`,
    orderNumber: token,
    token,
    customerNumber: DEMO_CUSTOMER.customerNumber,
    customerName: DEMO_CUSTOMER.name,
    customerPhone: DEMO_CUSTOMER.phone,
    district: DEMO_CUSTOMER.district,
    municipality: DEMO_CUSTOMER.municipality,
    wardNo: DEMO_CUSTOMER.wardNo,
    place: DEMO_CUSTOMER.place,
    status,
    createdAt,
    updatedAt: new Date(now).toISOString(),
    acceptedAt: status !== 'pending' ? new Date(now - 900_000).toISOString() : undefined,
    packedAt:
      status === 'accepted' || status === 'out_for_delivery' || status === 'completed'
        ? new Date(now - 600_000).toISOString()
        : undefined,
    outForDeliveryAt: status === 'out_for_delivery' || status === 'completed' ? new Date(now - 300_000).toISOString() : undefined,
    completedAt: status === 'completed' ? new Date(now - 60_000).toISOString() : undefined,
    totalAmount: unitPrice,
    deliveryCharge: deliveryFee,
    items: [
      {
        productId: targetItem.id,
        name: targetItem.name,
        image: targetItem.images?.[0] || targetItem.image || '',
        price: unitPrice,
        originalPrice: unitPrice,
        quantity: 1,
        size: 'L'
      }
    ],
    ...extra
  };
}

// Browser-side helper library injected into every loaded page for silky cursor glides, tap ripples, smooth scrolls & typing
const CURSOR_HELPER_SCRIPT = `
(() => {
  if (window.__guideUI) return;

  const style = document.createElement('style');
  style.id = '__guide_cursor_style';
  style.textContent = \`
    #__guide_cursor {
      position: fixed;
      top: 0;
      left: 0;
      width: 28px;
      height: 28px;
      margin-left: -14px;
      margin-top: -14px;
      border-radius: 9999px;
      background: rgba(16, 185, 129, 0.34);
      border: 2.5px solid #ffffff;
      box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.52), 0 6px 18px rgba(0, 0, 0, 0.32);
      pointer-events: none;
      z-index: 2147483647;
      opacity: 0;
      transform: translate3d(-100px, -100px, 0) scale(1);
      transition: opacity 0.22s ease, transform 0.1s ease;
    }
    #__guide_cursor.pressing {
      background: rgba(16, 185, 129, 0.65);
    }
    .__guide_ripple {
      position: fixed;
      width: 44px;
      height: 44px;
      margin-left: -22px;
      margin-top: -22px;
      border-radius: 9999px;
      border: 3px solid #10b981;
      background: rgba(16, 185, 129, 0.25);
      pointer-events: none;
      z-index: 2147483646;
      animation: __guide_ripple_anim 520ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    @keyframes __guide_ripple_anim {
      0% { transform: scale(0.45); opacity: 0.95; }
      100% { transform: scale(2.25); opacity: 0; }
    }
  \`;
  document.head.appendChild(style);

  const cursor = document.createElement('div');
  cursor.id = '__guide_cursor';
  document.body.appendChild(cursor);

  let curX = Math.round(window.innerWidth * 0.5);
  let curY = Math.round(window.innerHeight * 0.5);

  const setPos = (x, y, scale = 1) => {
    curX = x;
    curY = y;
    cursor.style.opacity = '1';
    cursor.style.transform = \`translate3d(\${x.toFixed(1)}px, \${y.toFixed(1)}px, 0) scale(\${scale})\`;
  };

  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  const moveTo = (tx, ty, durationMs = 550) =>
    new Promise((resolve) => {
      const sx = curX;
      const sy = curY;
      const start = performance.now();
      cursor.style.opacity = '1';
      const step = (now) => {
        const p = Math.min(1, (now - start) / Math.max(60, durationMs));
        const e = easeInOutCubic(p);
        setPos(sx + (tx - sx) * e, sy + (ty - sy) * e, 1);
        if (p < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });

  const hide = () => {
    cursor.style.opacity = '0';
  };

  const rippleAt = (x, y) => {
    const r = document.createElement('div');
    r.className = '__guide_ripple';
    r.style.left = x + 'px';
    r.style.top = y + 'px';
    document.body.appendChild(r);
    setTimeout(() => r.remove(), 560);
  };

  const tapAt = async (x, y, moveMs = 520) => {
    await moveTo(x, y, moveMs);
    cursor.classList.add('pressing');
    setPos(x, y, 0.78);
    rippleAt(x, y);
    await new Promise((r) => setTimeout(r, 140));
    cursor.classList.remove('pressing');
    setPos(x, y, 1);
    await new Promise((r) => setTimeout(r, 90));
  };

  const tapEl = async (el, moveMs = 560, doClick = true) => {
    if (!el) return false;
    const rect0 = el.getBoundingClientRect();
    if (rect0.top < 12 || rect0.bottom > window.innerHeight - 12) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await new Promise((r) => setTimeout(r, 380));
    }
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cx = Math.max(12, Math.min(window.innerWidth - 12, r.left + r.width / 2));
    const cy = Math.max(12, Math.min(window.innerHeight - 12, r.top + r.height / 2));
    await tapAt(cx, cy, moveMs);
    if (doClick) {
      el.click();
    }
    return true;
  };

  const smoothScrollWindow = (targetY, durationMs = 1100) =>
    new Promise((resolve) => {
      const startY = window.scrollY;
      const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const destY = Math.max(0, Math.min(maxY, targetY));
      const start = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - start) / Math.max(80, durationMs));
        window.scrollTo(0, startY + (destY - startY) * easeInOutCubic(p));
        if (p < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });

  const smoothScrollEl = (el, targetTop, durationMs = 1000) =>
    new Promise((resolve) => {
      if (!el) return resolve();
      const startTop = el.scrollTop;
      const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
      const destTop = Math.max(0, Math.min(maxTop, targetTop));
      const start = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - start) / Math.max(80, durationMs));
        el.scrollTop = startTop + (destTop - startTop) * easeInOutCubic(p);
        if (p < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });

  const typeInto = async (el, text, charMs = 55) => {
    if (!el) return false;
    await tapEl(el, 480, true);
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    let cur = '';
    for (const ch of text) {
      cur += ch;
      if (setter) setter.call(el, cur);
      else el.value = cur;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, charMs));
    }
    return true;
  };

  const clearInput = async (el) => {
    if (!el) return;
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, '');
    else el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  window.__guideUI = {
    setPos,
    moveTo,
    hide,
    rippleAt,
    tapAt,
    tapEl,
    smoothScrollWindow,
    smoothScrollEl,
    typeInto,
    clearInput
  };
})();
`;

function parseArgs(): { group?: number; only?: Set<string>; force: boolean } {
  const argv = process.argv.slice(2);
  let group: number | undefined;
  let only: Set<string> | undefined;
  let force = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--group' && argv[i + 1]) {
      group = Number(argv[++i]);
    } else if (argv[i] === '--only' && argv[i + 1]) {
      only = new Set(argv[++i].split(',').map((s) => s.trim()).filter(Boolean));
    } else if (argv[i] === '--force') {
      force = true;
    }
  }
  return { group, only, force };
}

async function run(): Promise<void> {
  const args = parseArgs();
  fs.mkdirSync(CLIPS_DIR, { recursive: true });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const store = loadSanitizedLiveStore();
  console.log(`[live-rec] Loaded sanitized live store "${store.settings.shopName}" (${store.groups.length} groups)`);

  const state: CaptureState = {
    role: 'guest',
    orders: [],
    ov: 10
  };

  const shouldRecord = (clipName: string, clipGroup: number): boolean => {
    if (args.only && !args.only.has(clipName)) return false;
    if (args.group && clipGroup !== args.group) return false;
    const outMp4 = path.join(CLIPS_DIR, `${clipName}.mp4`);
    if (!args.force && fs.existsSync(outMp4) && fs.statSync(outMp4).size > 20_000) {
      console.log(`[live-rec] Skipping cached ${clipName}.mp4`);
      return false;
    }
    return true;
  };

  const chrome: ChildProcess = spawn(
    CHROME_BIN,
    [
      `--remote-debugging-port=${CDP_PORT}`,
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--window-size=1280,720',
      'about:blank'
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  let cdp: CDPClient | null = null;
  try {
    const wsUrl = await waitForChrome(CDP_PORT);
    cdp = await connectCDP(wsUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Fetch.enable', {
      patterns: [
        { urlPattern: `${BASE_URL}/api/auth/session*` },
        { urlPattern: `${BASE_URL}/api/sync*` },
        { urlPattern: `${BASE_URL}/api/orders*` },
        { urlPattern: `${BASE_URL}/api/presence/*` },
        { urlPattern: `${BASE_URL}/api/chat*` },
        { urlPattern: `${BASE_URL}/api/feedback*` }
      ]
    });

    cdp.on('Fetch.requestPaused', async (ev) => {
      const url: string = ev.request.url;
      const method: string = ev.request.method;
      const respondJson = async (bodyObj: any, status = 200) => {
        const jsonStr = JSON.stringify(bodyObj);
        try {
          await cdp!.send('Fetch.fulfillRequest', {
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
        if (state.role === 'guest') return respondJson({ ok: true, authenticated: false });
        if (state.role === 'customer') {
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
        return respondJson({
          ok: true,
          authenticated: true,
          role: 'service',
          user: { id: 'manager' },
          customer: null,
          session: {
            role: 'service',
            userId: 'manager',
            username: 'manager',
            expiresAt: Date.now() + 3600_000
          }
        });
      }

      if (url.includes('/api/sync/ticket') || url.includes('/api/sync/stream')) {
        return respondJson({ ok: false, disabled: true }, 200);
      }

      if (url.includes('/api/sync')) {
        const authenticated = state.role !== 'guest';
        const role = state.role === 'service' ? 'service' : 'customer';
        return respondJson({
          role,
          authenticated,
          gv: 100,
          sv: 100,
          ov: authenticated ? state.ov : -1,
          mv: authenticated ? 1 : -1,
          cv: authenticated ? 1 : -1,
          settings: store.settings,
          groups: store.groups,
          ...(authenticated ? { orders: state.orders, messages: [] } : {})
        });
      }

      if (url.includes('/api/orders') && method === 'POST') {
        let parsed: any = {};
        try {
          parsed = JSON.parse(ev.request.postData || '{}');
        } catch {
          /* ignore */
        }
        const incoming = Array.isArray(parsed.orders) ? parsed.orders : [];
        const assigned = incoming.map((o: any, idx: number) => ({
          ...o,
          id: o.id || `ord-live-${Date.now()}-${idx}`,
          token: o.token || 'TW-108',
          status: o.status || 'pending',
          createdAt: o.createdAt || new Date().toISOString()
        }));
        if (assigned.length > 0) {
          state.orders = [...assigned, ...state.orders.filter((x) => !assigned.some((a: any) => a.id === x.id))];
          state.ov++;
        }
        return respondJson({
          ok: true,
          ov: state.ov,
          orders: state.orders,
          assignedTokens: assigned.reduce((acc: any, o: any) => {
            acc[o.id] = o.token;
            return acc;
          }, {})
        });
      }

      if (url.includes('/api/presence/')) return respondJson({ ok: true });
      if (url.includes('/api/feedback')) return respondJson({ ok: true, reviews: [], summary: {} });

      if (url.includes('/api/chat') && method === 'POST') {
        return respondJson({
          ok: true,
          reply:
            'नमस्ते! **Multi Venus shirts** अहिले स्टकमा छ (मूल्य रु. 2,000, साइज S–XXL)। काठमाडौं उपत्यका भित्र १–२ दिनमै Cash on Delivery उपलब्ध छ। अर्डर गर्न प्रोडक्टको हरियो **Order** बटनमा थिच्नुहोस्!'
        });
      }

      try {
        await cdp!.send('Fetch.continueRequest', { requestId: ev.requestId });
      } catch {
        /* ignore */
      }
    });

    const evalJs = async <T = any>(expression: string): Promise<T> => {
      const res = await cdp!.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true
      });
      if (res.exceptionDetails) {
        throw new Error(`Eval error: ${JSON.stringify(res.exceptionDetails)}`);
      }
      return res.result?.value as T;
    };

    const setViewport = async (width: number, height: number, scale: number, mobile: boolean) => {
      await cdp!.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: scale,
        mobile
      });
    };

    const loadApp = async (
      role: CaptureState['role'],
      opts: {
        width: number;
        height: number;
        scale: number;
        mobile: boolean;
        portal?: 'customer' | 'service';
        screen?: 'welcome' | 'store';
      }
    ) => {
      state.role = role;
      await setViewport(opts.width, opts.height, opts.scale, opts.mobile);
      await cdp!.send('Page.navigate', { url: BASE_URL });
      await sleep(750);
      await evalJs(`(() => {
        localStorage.setItem('np_theme', 'light');
        localStorage.setItem('np_cols_view_v1', '${opts.mobile ? '2' : '4'}');
        localStorage.setItem('np_cols_mobile_v1', '2');
        localStorage.setItem('np_cols_desktop_v1', '4');
        document.documentElement.classList.remove('dark');
        sessionStorage.clear();
        localStorage.setItem('np_active_portal_v1', '${opts.portal || 'customer'}');
        localStorage.setItem('np_screen_v1', '${opts.screen || 'welcome'}');
      })()`);
      await cdp!.send('Page.reload', { ignoreCache: true });
      await sleep(700);
      const wantCustomerHeader = role === 'customer' && (opts.screen || 'welcome') === 'store';
      const wantServiceHub = role === 'service';
      for (let i = 0; i < 36; i++) {
        const ready = await evalJs<boolean>(`(() => {
          const root = document.getElementById('root');
          if (!root || root.innerText.trim().length < 15) return false;
          if (${wantCustomerHeader} && !document.querySelector('[data-testid="header-cart-button"]')) return false;
          if (${wantServiceHub} && !/Manager Hub|Orders Hub/i.test(root.innerText)) return false;
          const imgs = Array.from(document.querySelectorAll('img'));
          return imgs.every(im => im.complete);
        })()`);
        if (ready) break;
        await sleep(250);
      }
      await sleep(450);
      await evalJs(CURSOR_HELPER_SCRIPT);
    };

    const saveShot = async (name: string) => {
      const { data } = await cdp!.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS_DIR, `${name}.png`), Buffer.from(data, 'base64'));
    };

    /**
     * Records a genuine live interactive browser video clip via CDP Page.startScreencast,
     * converting exact frame timestamps via ffconcat into a smooth 30fps MP4 of exact targetDurationSec.
     */
    const recordClip = async (
      clipName: string,
      targetDurationSec: number,
      actionFn: () => Promise<void>
    ): Promise<void> => {
      const framesDir = path.join(CLIPS_DIR, `_frames_${clipName}`);
      fs.rmSync(framesDir, { recursive: true, force: true });
      fs.mkdirSync(framesDir, { recursive: true });

      const frames: Array<{ file: string; tMs: number }> = [];
      let frameIdx = 0;
      const startMs = Date.now();
      let active = true;

      // Guarantee crisp frame 0 right away
      const initCap = await cdp!.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
      const f0 = path.join(framesDir, `f_${String(frameIdx++).padStart(5, '0')}.jpg`);
      fs.writeFileSync(f0, Buffer.from(initCap.data, 'base64'));
      frames.push({ file: f0, tMs: 0 });

      const unsub = cdp!.on('Page.screencastFrame', async (ev) => {
        try {
          await cdp!.send('Page.screencastFrameAck', { sessionId: ev.sessionId });
        } catch {
          /* ignore */
        }
        if (!active) return;
        const fp = path.join(framesDir, `f_${String(frameIdx++).padStart(5, '0')}.jpg`);
        fs.writeFileSync(fp, Buffer.from(ev.data, 'base64'));
        frames.push({ file: fp, tMs: Math.max(1, Date.now() - startMs) });
      });

      await cdp!.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 92,
        everyNthFrame: 1
      });

      try {
        await actionFn();
      } catch (err) {
        console.warn(`[live-rec] Non-fatal action warning in ${clipName}:`, (err as Error).message);
      }

      // Capture final steady frame and stop screencast
      await sleep(250);
      const endCap = await cdp!.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
      const endMs = Math.max(frames[frames.length - 1].tMs + 100, Date.now() - startMs);
      const fLast = path.join(framesDir, `f_${String(frameIdx++).padStart(5, '0')}.jpg`);
      fs.writeFileSync(fLast, Buffer.from(endCap.data, 'base64'));
      frames.push({ file: fLast, tMs: endMs });

      active = false;
      unsub();
      try {
        await cdp!.send('Page.stopScreencast');
      } catch {
        /* ignore */
      }

      const rawDurSec = Math.max(1.0, endMs / 1000);
      // Pace live interactions smoothly across the spoken window (gentle stretch up to 1.65x so motion stays alive)
      const timeScale =
        rawDurSec > targetDurationSec - 0.2
          ? (targetDurationSec - 0.15) / rawDurSec
          : Math.min(1.65, Math.max(1.0, (targetDurationSec - 0.7) / rawDurSec));

      const concatLines: string[] = ['ffconcat version 1.0'];
      let accumulated = 0;
      for (let i = 0; i < frames.length; i++) {
        const curT = (frames[i].tMs / 1000) * timeScale;
        const nextT = i < frames.length - 1 ? (frames[i + 1].tMs / 1000) * timeScale : targetDurationSec;
        const dur = Math.max(0.02, nextT - curT);
        concatLines.push(`file '${frames[i].file.replace(/'/g, "'\\''")}'`);
        concatLines.push(`duration ${dur.toFixed(4)}`);
        accumulated += dur;
      }
      // Repeat last file per ffconcat spec so final duration is respected
      concatLines.push(`file '${frames[frames.length - 1].file.replace(/'/g, "'\\''")}'`);

      const ffconcatPath = path.join(framesDir, 'list.ffconcat');
      fs.writeFileSync(ffconcatPath, concatLines.join('\n'), 'utf8');

      const outMp4 = path.join(CLIPS_DIR, `${clipName}.mp4`);
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f', 'concat',
          '-safe', '0',
          '-i', ffconcatPath,
          '-vf', `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`,
          '-t', targetDurationSec.toFixed(3),
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '19',
          '-pix_fmt', 'yuv420p',
          '-an',
          outMp4
        ],
        { stdio: 'pipe' }
      );

      fs.rmSync(framesDir, { recursive: true, force: true });
      console.log(
        `[live-rec] Recorded ${clipName}.mp4 (${frames.length} live frames, raw ${rawDurSec.toFixed(1)}s -> ${targetDurationSec.toFixed(2)}s)`
      );
    };

    // ===================== GROUP 1: CH 1 & CH 2 =====================

    if (shouldRecord('welcome_desktop', 1)) {
      await loadApp('guest', { width: 1280, height: 720, scale: 1, mobile: false, screen: 'welcome' });
      await recordClip('welcome_desktop', SCENE_CLIP_DURATIONS['01a_welcome'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 700));
          const menuBtn = document.querySelector('button[aria-label*="menu" i], button[aria-label*="info" i]');
          if (menuBtn) {
            await window.__guideUI.tapEl(menuBtn, 750, true);
            await new Promise(r => setTimeout(r, 2000));
            const closeBtn = Array.from(document.querySelectorAll('button[aria-label*="close" i]')).pop();
            if (closeBtn) await window.__guideUI.tapEl(closeBtn, 600, true);
          }
          await new Promise(r => setTimeout(r, 500));
          await window.__guideUI.smoothScrollWindow(360, 1400);
          await new Promise(r => setTimeout(r, 600));
          await window.__guideUI.smoothScrollWindow(0, 1000);
          const signInBtn = Array.from(document.querySelectorAll('button')).find(b => /sign in|enter/i.test(b.innerText || ''));
          if (signInBtn) await window.__guideUI.tapEl(signInBtn, 900, false);
          await new Promise(r => setTimeout(r, 1200));
        })()`);
      });
    }

    if (shouldRecord('welcome_mobile', 1)) {
      await loadApp('guest', { width: 390, height: 844, scale: 1.5, mobile: true, screen: 'welcome' });
      await recordClip('welcome_mobile', SCENE_CLIP_DURATIONS['01a_welcome'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 750));
          const menuBtn = document.querySelector('button[aria-label*="menu" i], button[aria-label*="info" i]');
          if (menuBtn) {
            await window.__guideUI.tapEl(menuBtn, 700, true);
            await new Promise(r => setTimeout(r, 1800));
            const closeBtn = Array.from(document.querySelectorAll('button[aria-label*="close" i]')).pop();
            if (closeBtn) await window.__guideUI.tapEl(closeBtn, 600, true);
          }
          await new Promise(r => setTimeout(r, 500));
          await window.__guideUI.smoothScrollWindow(420, 1500);
          await new Promise(r => setTimeout(r, 600));
          await window.__guideUI.smoothScrollWindow(0, 1100);
          const signInBtn = Array.from(document.querySelectorAll('button')).find(b => /sign in|enter/i.test(b.innerText || ''));
          if (signInBtn) {
            await window.__guideUI.tapEl(signInBtn, 850, true);
            await new Promise(r => setTimeout(r, 1500));
          }
        })()`);
      });
    }

    if (shouldRecord('auth_login_mobile', 1)) {
      await loadApp('guest', { width: 390, height: 844, scale: 1.5, mobile: true, screen: 'welcome' });
      await evalJs(`Array.from(document.querySelectorAll('button')).find(b => /sign in|enter/i.test(b.innerText || ''))?.click()`);
      await sleep(600);
      await recordClip('auth_login_mobile', SCENE_CLIP_DURATIONS['01b_auth'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 700));
          const idInput = document.querySelector('input[autocomplete="username"], form input[type="text"]');
          if (idInput) await window.__guideUI.typeInto(idInput, '9800001234', 100);
          await new Promise(r => setTimeout(r, 500));
          const pwInput = document.querySelector('input[type="password"]');
          if (pwInput) await window.__guideUI.typeInto(pwInput, '4829', 130);
          await new Promise(r => setTimeout(r, 650));
          const signInBtn = document.querySelector('form button[type="submit"]');
          if (signInBtn) await window.__guideUI.tapEl(signInBtn, 750, false);
          await new Promise(r => setTimeout(r, 1800));
        })()`);
      });
    }

    if (shouldRecord('auth_register_mobile', 1)) {
      await loadApp('guest', { width: 390, height: 844, scale: 1.5, mobile: true, screen: 'welcome' });
      await evalJs(`Array.from(document.querySelectorAll('button')).find(b => /sign in|enter/i.test(b.innerText || ''))?.click()`);
      await sleep(600);
      await recordClip('auth_register_mobile', SCENE_CLIP_DURATIONS['01b_auth'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 600));
          const createBtn = Array.from(document.querySelectorAll('button')).find(b => /create account/i.test(b.innerText || ''));
          if (createBtn) await window.__guideUI.tapEl(createBtn, 680, true);
          await new Promise(r => setTimeout(r, 650));
          const inputs = Array.from(document.querySelectorAll('form input'));
          if (inputs[0]) await window.__guideUI.typeInto(inputs[0], 'Aarav Sharma', 75);
          if (inputs[1]) await window.__guideUI.typeInto(inputs[1], '9800001234', 75);
          await new Promise(r => setTimeout(r, 450));
          const scroller = Array.from(document.querySelectorAll('.overflow-y-auto')).find(el => el.scrollHeight > el.clientHeight + 40);
          if (scroller) {
            await window.__guideUI.smoothScrollEl(scroller, scroller.scrollHeight * 0.52, 1200);
            await new Promise(r => setTimeout(r, 650));
            await window.__guideUI.smoothScrollEl(scroller, scroller.scrollHeight, 1200);
          }
          await new Promise(r => setTimeout(r, 550));
          // Highlight the new "Select Gmail from your phone" button!
          const gmailBtn = document.querySelector('[data-testid="google-gmail-picker"] button');
          if (gmailBtn) {
            await window.__guideUI.tapEl(gmailBtn, 750, false);
            await new Promise(r => setTimeout(r, 950));
            const r = gmailBtn.getBoundingClientRect();
            window.__guideUI.rippleAt(r.left + r.width / 2, r.top + r.height / 2);
          }
          await new Promise(r => setTimeout(r, 1500));
        })()`);
      });
    }

    if (shouldRecord('home_desktop', 1)) {
      state.orders = [];
      await loadApp('customer', { width: 1280, height: 720, scale: 1, mobile: false, portal: 'customer', screen: 'store' });
      await saveShot('home_desktop');
      await recordClip('home_desktop', SCENE_CLIP_DURATIONS['02a_home'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 900));
          await window.__guideUI.moveTo(140, 42, 600);
          await window.__guideUI.moveTo(1160, 42, 1100);
          await new Promise(r => setTimeout(r, 600));
          await window.__guideUI.smoothScrollWindow(680, 2400);
          await new Promise(r => setTimeout(r, 900));
          await window.__guideUI.smoothScrollWindow(0, 1800);
          await new Promise(r => setTimeout(r, 900));
        })()`);
      });
    }

    if (shouldRecord('home_mobile', 1)) {
      state.orders = [];
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await saveShot('home_mobile');
      await recordClip('home_mobile', SCENE_CLIP_DURATIONS['02a_home'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 700));
          const menuBtn = document.querySelector('button[aria-label*="menu" i]') || document.querySelector('header button');
          if (menuBtn) await window.__guideUI.tapEl(menuBtn, 600, false);
          await new Promise(r => setTimeout(r, 500));
          const bagBtn = document.querySelector('[data-testid="header-cart-button"]');
          if (bagBtn) await window.__guideUI.tapEl(bagBtn, 750, false);
          await new Promise(r => setTimeout(r, 500));
          const gridBtn = Array.from(document.querySelectorAll('header button')).find(b => /grid|column|layout/i.test(b.getAttribute('aria-label') || b.getAttribute('title') || ''));
          if (gridBtn) {
            await window.__guideUI.tapEl(gridBtn, 600, true);
            await new Promise(r => setTimeout(r, 1100));
            await window.__guideUI.tapEl(gridBtn, 400, true);
            await new Promise(r => setTimeout(r, 600));
          }
          await window.__guideUI.smoothScrollWindow(760, 2500);
          await new Promise(r => setTimeout(r, 900));
          await window.__guideUI.smoothScrollWindow(0, 1800);
          await new Promise(r => setTimeout(r, 700));
        })()`);
      });
    }

    // ===================== GROUP 2: CH 2B & CH 3 =====================

    if (shouldRecord('filters_desktop', 2)) {
      state.orders = [];
      await loadApp('customer', { width: 1280, height: 720, scale: 1, mobile: false, portal: 'customer', screen: 'store' });
      await recordClip('filters_desktop', SCENE_CLIP_DURATIONS['02b_search_categories'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 800));
          const filterBtn = Array.from(document.querySelectorAll('button')).find(b => /filter/i.test(b.innerText || b.getAttribute('aria-label') || ''));
          if (filterBtn) {
            await window.__guideUI.tapEl(filterBtn, 750, true);
            await new Promise(r => setTimeout(r, 1400));
            const sortOpt = Array.from(document.querySelectorAll('button')).find(b => /low to high|price/i.test(b.innerText || ''));
            if (sortOpt) {
              await window.__guideUI.tapEl(sortOpt, 700, true);
              await new Promise(r => setTimeout(r, 1400));
            }
            const applyBtn = Array.from(document.querySelectorAll('button')).find(b => /apply|show|done/i.test(b.innerText || ''));
            if (applyBtn) {
              await window.__guideUI.tapEl(applyBtn, 650, true);
              await new Promise(r => setTimeout(r, 1200));
            }
          }
          await window.__guideUI.smoothScrollWindow(480, 1800);
          await new Promise(r => setTimeout(r, 1200));
        })()`);
      });
    }

    if (shouldRecord('search_cat_mobile', 2)) {
      state.orders = [];
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await recordClip('search_cat_mobile', SCENE_CLIP_DURATIONS['02b_search_categories'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 600));
          const searchInput = document.querySelector('input[type="search"], input[placeholder*="search" i]');
          if (searchInput) {
            await window.__guideUI.typeInto(searchInput, 'shirt', 110);
            await new Promise(r => setTimeout(r, 1500));
            await window.__guideUI.clearInput(searchInput);
            await new Promise(r => setTimeout(r, 700));
          }
          // Tap through categories visibly
          const catNames = ['men', 'footwear', 'combo'];
          for (const cn of catNames) {
            const btn = Array.from(document.querySelectorAll('button')).find(b => {
              const txt = (b.innerText || '').trim().toLowerCase();
              const r = b.getBoundingClientRect();
              return r.width > 20 && r.height > 20 && r.top > 40 && r.top < 420 && txt.includes(cn);
            });
            if (btn) {
              await window.__guideUI.tapEl(btn, 680, true);
              await new Promise(r => setTimeout(r, 1400));
            }
          }
          const filterBtn = Array.from(document.querySelectorAll('button')).find(b => /filter/i.test(b.innerText || b.getAttribute('aria-label') || ''));
          if (filterBtn) {
            await window.__guideUI.tapEl(filterBtn, 680, true);
            await new Promise(r => setTimeout(r, 1500));
          }
        })()`);
      });
    }

    if (shouldRecord('product_card_mobile', 2)) {
      state.orders = [];
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await recordClip('product_card_mobile', SCENE_CLIP_DURATIONS['03a_product_zoom'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 700));
          await window.__guideUI.smoothScrollWindow(520, 1600);
          await new Promise(r => setTimeout(r, 600));
          const favBtn = Array.from(document.querySelectorAll('button[aria-label*="fav" i], button[title*="fav" i]')).find(b => {
            const r = b.getBoundingClientRect();
            return r.top >= 80 && r.top <= 700 && r.width > 0;
          });
          if (favBtn) {
            await window.__guideUI.tapEl(favBtn, 750, true);
            await new Promise(r => setTimeout(r, 1400));
          }
          const prodImg = Array.from(document.querySelectorAll('main img')).find(im => {
            const r = im.getBoundingClientRect();
            return r.width >= 100 && r.height >= 100 && r.top >= 140 && r.top <= 650;
          });
          if (prodImg) {
            const clickable = prodImg.closest('button, [role="button"]') || prodImg;
            await window.__guideUI.tapEl(clickable, 780, false);
            await new Promise(r => setTimeout(r, 1200));
          }
        })()`);
      });
    }

    if (shouldRecord('product_zoom_mobile', 2)) {
      state.orders = [];
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await evalJs(`window.scrollTo(0, 480)`);
      await sleep(450);
      await recordClip('product_zoom_mobile', SCENE_CLIP_DURATIONS['03a_product_zoom'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 600));
          const prodImg = Array.from(document.querySelectorAll('main img')).find(im => {
            const r = im.getBoundingClientRect();
            return r.width >= 100 && r.height >= 100 && r.top >= 120 && r.top <= 680;
          });
          if (prodImg) {
            const clickable = prodImg.closest('button, [role="button"]') || prodImg;
            await window.__guideUI.tapEl(clickable, 700, true);
            await new Promise(r => setTimeout(r, 1500));
          }
          // Tap next photo or zoom controls if present
          const nextBtn = Array.from(document.querySelectorAll('button[aria-label*="next" i], button[title*="next" i]')).pop();
          if (nextBtn) {
            await window.__guideUI.tapEl(nextBtn, 680, true);
            await new Promise(r => setTimeout(r, 1300));
          }
          // Glide across zoomed garment to showcase fabric details
          await window.__guideUI.moveTo(195, 360, 700);
          await window.__guideUI.tapAt(195, 360, 400);
          await new Promise(r => setTimeout(r, 1500));
          await window.__guideUI.moveTo(230, 460, 900);
          await new Promise(r => setTimeout(r, 1200));
        })()`);
      });
    }

    if (shouldRecord('combo_desktop', 2)) {
      state.orders = [];
      await loadApp('customer', { width: 1280, height: 720, scale: 1, mobile: false, portal: 'customer', screen: 'store' });
      await recordClip('combo_desktop', SCENE_CLIP_DURATIONS['03b_combo_sizes'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 600));
          const comboBtn = Array.from(document.querySelectorAll('button')).find(b => /combo/i.test(b.innerText || ''));
          if (comboBtn) {
            await window.__guideUI.tapEl(comboBtn, 720, true);
            await new Promise(r => setTimeout(r, 1300));
          }
          await window.__guideUI.smoothScrollWindow(520, 2200);
          await new Promise(r => setTimeout(r, 1200));
          await window.__guideUI.smoothScrollWindow(0, 1500);
          await new Promise(r => setTimeout(r, 800));
        })()`);
      });
    }

    if (shouldRecord('size_guide_mobile', 2)) {
      state.orders = [];
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await evalJs(`window.scrollTo(0, 420)`);
      await sleep(400);
      await recordClip('size_guide_mobile', SCENE_CLIP_DURATIONS['03b_combo_sizes'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 600));
          const orderBtn = Array.from(document.querySelectorAll('main button')).find(b => /^order$/i.test((b.innerText || '').trim()) && b.getBoundingClientRect().top > 60 && b.getBoundingClientRect().top < 780)
            || Array.from(document.querySelectorAll('main button')).find(b => /^order$/i.test((b.innerText || '').trim()));
          if (orderBtn) {
            await window.__guideUI.tapEl(orderBtn, 700, true);
            await new Promise(r => setTimeout(r, 1100));
          }
          const sgBtn = Array.from(document.querySelectorAll('button')).find(b => /size guide/i.test(b.innerText || ''));
          if (sgBtn) {
            await window.__guideUI.tapEl(sgBtn, 750, true);
            await new Promise(r => setTimeout(r, 1300));
            const scroller = Array.from(document.querySelectorAll('.overflow-y-auto')).pop();
            if (scroller && scroller.scrollHeight > scroller.clientHeight + 20) {
              await window.__guideUI.smoothScrollEl(scroller, scroller.scrollHeight, 1400);
              await new Promise(r => setTimeout(r, 900));
              await window.__guideUI.smoothScrollEl(scroller, 0, 1000);
            }
          }
          await new Promise(r => setTimeout(r, 1200));
        })()`);
      });
    }

    // ===================== GROUP 3: CH 4 & CH 5 =====================

    if (shouldRecord('order_modal_mobile', 3)) {
      state.orders = [];
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await evalJs(`window.scrollTo(0, 420)`);
      await sleep(400);
      await recordClip('order_modal_mobile', SCENE_CLIP_DURATIONS['04a_order_modal'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 700));
          const orderBtn = Array.from(document.querySelectorAll('main button')).find(b => /^order$/i.test((b.innerText || '').trim()) && b.getBoundingClientRect().top > 60 && b.getBoundingClientRect().top < 780)
            || Array.from(document.querySelectorAll('main button')).find(b => /^order$/i.test((b.innerText || '').trim()));
          if (orderBtn) {
            await window.__guideUI.tapEl(orderBtn, 750, true);
            await new Promise(r => setTimeout(r, 1100));
          }
          // Pick size L (or M)
          const sizeBtn = Array.from(document.querySelectorAll('button')).find(b => /^(L|M|XL)$/i.test((b.innerText || '').trim()));
          if (sizeBtn) {
            await window.__guideUI.tapEl(sizeBtn, 680, true);
            await new Promise(r => setTimeout(r, 900));
          }
          // Increase quantity (+)
          const plusBtn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').trim() === '+');
          if (plusBtn) {
            await window.__guideUI.tapEl(plusBtn, 620, true);
            await new Promise(r => setTimeout(r, 900));
          }
          // Smooth scroll modal down to Promo Code, GPS pin, and COD breakdown
          const scroller = Array.from(document.querySelectorAll('.overflow-y-auto')).find(el => el.scrollHeight > el.clientHeight + 40 && el.getBoundingClientRect().height > 300);
          if (scroller) {
            await window.__guideUI.smoothScrollEl(scroller, scroller.scrollHeight * 0.55, 1400);
            await new Promise(r => setTimeout(r, 1100));
            await window.__guideUI.smoothScrollEl(scroller, scroller.scrollHeight, 1400);
          }
          await new Promise(r => setTimeout(r, 1200));
          const confirmBtn = Array.from(document.querySelectorAll('button')).find(b => /confirm order/i.test(b.innerText || ''));
          if (confirmBtn) await window.__guideUI.tapEl(confirmBtn, 750, false);
          await new Promise(r => setTimeout(r, 1400));
        })()`);
      });
    }

    if (shouldRecord('order_placed_desktop', 3)) {
      state.orders = [];
      await loadApp('customer', { width: 1280, height: 720, scale: 1, mobile: false, portal: 'customer', screen: 'store' });
      await evalJs(`Array.from(document.querySelectorAll('main button')).find(b => /^order$/i.test((b.innerText || '').trim()))?.click()`);
      await sleep(550);
      await recordClip('order_placed_desktop', SCENE_CLIP_DURATIONS['04b_order_placed'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 800));
          const confirmBtn = Array.from(document.querySelectorAll('button')).find(b => /confirm order/i.test(b.innerText || ''));
          if (confirmBtn) {
            await window.__guideUI.tapEl(confirmBtn, 800, true);
            await new Promise(r => setTimeout(r, 2800));
          }
          await window.__guideUI.hide();
          await new Promise(r => setTimeout(r, 1800));
        })()`);
      });
    }

    if (shouldRecord('order_placed_mobile', 3)) {
      state.orders = [];
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await evalJs(`Array.from(document.querySelectorAll('main button')).find(b => /^order$/i.test((b.innerText || '').trim()))?.click()`);
      await sleep(550);
      await recordClip('order_placed_mobile', SCENE_CLIP_DURATIONS['04b_order_placed'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 700));
          const confirmBtn = Array.from(document.querySelectorAll('button')).find(b => /confirm order/i.test(b.innerText || ''));
          if (confirmBtn) {
            await window.__guideUI.tapEl(confirmBtn, 750, true);
            await new Promise(r => setTimeout(r, 3200));
          }
          const doneBtn = Array.from(document.querySelectorAll('button')).find(b => /continue|done|close|ok/i.test(b.innerText || ''));
          if (doneBtn) {
            await window.__guideUI.tapEl(doneBtn, 700, true);
            await new Promise(r => setTimeout(r, 900));
            const bagBtn = document.querySelector('[data-testid="header-cart-button"]');
            if (bagBtn) {
              await window.__guideUI.tapEl(bagBtn, 750, false);
              await new Promise(r => setTimeout(r, 900));
            }
          }
        })()`);
      });
    }

    if (shouldRecord('manager_flow_desktop', 3)) {
      // ONLY our single sanitized demo order ("Aarav Sharma · TW-108") is in state.orders!
      state.orders = [buildDemoOrder(store, 'pending', 'mgr1', 'TW-108')];
      state.ov++;
      await loadApp('service', { width: 1280, height: 720, scale: 1, mobile: false, portal: 'service', screen: 'store' });
      await recordClip('manager_flow_desktop', SCENE_CLIP_DURATIONS['05a_manager_flow'], async () => {
        await evalJs(`(async () => {
          const clickConfirmDialog = async () => {
            await new Promise(r => setTimeout(r, 550));
            const dlg = document.querySelector('[role="dialog"]');
            if (!dlg) return;
            const btns = Array.from(dlg.querySelectorAll('button'));
            const confirmBtn = btns.find(b => !/cancel|close/i.test((b.innerText || '').trim()) && b.getBoundingClientRect().width > 50);
            if (confirmBtn) {
              await window.__guideUI.tapEl(confirmBtn, 620, true);
              await new Promise(r => setTimeout(r, 1200));
            }
          };

          await new Promise(r => setTimeout(r, 1100));
          // Click Accept on the live Pending demo order card (NOT the Accepted tab!)
          const acceptBtn = Array.from(document.querySelectorAll('button')).find(b => {
            const t = (b.innerText || '').trim();
            const r = b.getBoundingClientRect();
            return /^accept(\s+all.*)?$/i.test(t) && r.top > 220;
          });
          if (acceptBtn) {
            await window.__guideUI.tapEl(acceptBtn, 850, true);
            await clickConfirmDialog();
          }
          // Switch to Accepted tab to show live Accepted order card
          const acceptedTab = Array.from(document.querySelectorAll('button')).find(b => /^accepted/i.test((b.innerText || '').trim()) && b.getBoundingClientRect().top < 240);
          if (acceptedTab) {
            await window.__guideUI.tapEl(acceptedTab, 720, true);
            await new Promise(r => setTimeout(r, 1400));
          }
          // Click Start Packing if available
          const packBtn = Array.from(document.querySelectorAll('button')).find(b => /pack/i.test((b.innerText || '').trim()) && b.getBoundingClientRect().top > 220);
          if (packBtn) {
            await window.__guideUI.tapEl(packBtn, 750, true);
            await clickConfirmDialog();
          }
          // Click On the Way / Dispatch if available
          const dispatchBtn = Array.from(document.querySelectorAll('button')).find(b => /on the way|dispatch|out for delivery|send/i.test((b.innerText || '').trim()) && b.getBoundingClientRect().top > 220);
          if (dispatchBtn) {
            await window.__guideUI.tapEl(dispatchBtn, 750, true);
            await clickConfirmDialog();
          }
          await new Promise(r => setTimeout(r, 1400));
        })()`);
      });
    }

    // ===================== GROUP 4: CH 6 & CH 7 =====================

    if (shouldRecord('my_orders_desktop', 4)) {
      state.orders = [
        buildDemoOrder(store, 'accepted', 'c1', 'TW-108'),
        buildDemoOrder(store, 'pending', 'c2', 'TW-109'),
        buildDemoOrder(store, 'completed', 'c3', 'TW-104')
      ];
      state.ov++;
      await loadApp('customer', { width: 1280, height: 720, scale: 1, mobile: false, portal: 'customer', screen: 'store' });
      await recordClip('my_orders_desktop', SCENE_CLIP_DURATIONS['06a_my_orders'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 700));
          const bagBtn = document.querySelector('[data-testid="header-cart-button"]');
          if (bagBtn) {
            await window.__guideUI.tapEl(bagBtn, 750, true);
            await new Promise(r => setTimeout(r, 1400));
          }
          for (const tabText of ['pending', 'delivered', 'all']) {
            const tab = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').toLowerCase().includes(tabText) && b.getBoundingClientRect().height < 52);
            if (tab) {
              await window.__guideUI.tapEl(tab, 680, true);
              await new Promise(r => setTimeout(r, 1400));
            }
          }
        })()`);
      });
    }

    if (shouldRecord('my_orders_progress_mobile', 4)) {
      state.orders = [
        buildDemoOrder(store, 'accepted', 'c1', 'TW-108'),
        buildDemoOrder(store, 'pending', 'c2', 'TW-109'),
        buildDemoOrder(store, 'completed', 'c3', 'TW-104')
      ];
      state.ov++;
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await recordClip('my_orders_progress_mobile', SCENE_CLIP_DURATIONS['06a_my_orders'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 600));
          const bagBtn = document.querySelector('[data-testid="header-cart-button"]');
          if (bagBtn) {
            await window.__guideUI.tapEl(bagBtn, 700, true);
            await new Promise(r => setTimeout(r, 1200));
          }
          const scroller = Array.from(document.querySelectorAll('.overflow-y-auto')).find(el => el.scrollHeight > el.clientHeight + 40 && el.getBoundingClientRect().height > 300);
          if (scroller) {
            await window.__guideUI.smoothScrollEl(scroller, 260, 1400);
            await new Promise(r => setTimeout(r, 1100));
          }
          const pendTab = Array.from(document.querySelectorAll('button')).find(b => /pending/i.test(b.innerText || '') && b.getBoundingClientRect().height < 48);
          if (pendTab) {
            await window.__guideUI.tapEl(pendTab, 650, true);
            await new Promise(r => setTimeout(r, 1300));
          }
          const cancelBtn = Array.from(document.querySelectorAll('button')).find(b => /cancel/i.test(b.innerText || '') && b.getBoundingClientRect().top > 180);
          if (cancelBtn) {
            await window.__guideUI.tapEl(cancelBtn, 700, false);
            await new Promise(r => setTimeout(r, 1200));
          }
        })()`);
      });
    }

    if (shouldRecord('my_orders_tracking_mobile', 4)) {
      state.orders = [buildDemoOrder(store, 'out_for_delivery', 'c4', 'TW-108')];
      state.ov++;
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await evalJs(`document.querySelector('[data-testid="header-cart-button"]')?.click()`);
      await sleep(650);
      await recordClip('my_orders_tracking_mobile', SCENE_CLIP_DURATIONS['06b_tracking_review'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 800));
          const scroller = Array.from(document.querySelectorAll('.overflow-y-auto')).find(el => el.scrollHeight > el.clientHeight + 30 && el.getBoundingClientRect().height > 300);
          if (scroller) {
            await window.__guideUI.smoothScrollEl(scroller, scroller.scrollHeight, 1600);
            await new Promise(r => setTimeout(r, 1200));
            await window.__guideUI.smoothScrollEl(scroller, 0, 1200);
          }
          const locBtn = Array.from(document.querySelectorAll('button')).find(b => /location|pin|track|call/i.test(b.innerText || ''));
          if (locBtn) await window.__guideUI.tapEl(locBtn, 700, false);
          await new Promise(r => setTimeout(r, 1400));
        })()`);
      });
    }

    if (shouldRecord('my_orders_completed_mobile', 4)) {
      state.orders = [buildDemoOrder(store, 'completed', 'c5', 'TW-104')];
      state.ov++;
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await evalJs(`document.querySelector('[data-testid="header-cart-button"]')?.click()`);
      await sleep(600);
      await recordClip('my_orders_completed_mobile', SCENE_CLIP_DURATIONS['06b_tracking_review'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 600));
          const delTab = Array.from(document.querySelectorAll('button')).find(b => /delivered|completed/i.test(b.innerText || '') && b.getBoundingClientRect().height < 48);
          if (delTab) {
            await window.__guideUI.tapEl(delTab, 650, true);
            await new Promise(r => setTimeout(r, 900));
          }
          const scroller = Array.from(document.querySelectorAll('.overflow-y-auto')).find(el => el.scrollHeight > el.clientHeight + 30 && el.getBoundingClientRect().height > 300);
          if (scroller) {
            await window.__guideUI.smoothScrollEl(scroller, scroller.scrollHeight, 1300);
            await new Promise(r => setTimeout(r, 800));
          }
          const rateBtn = Array.from(document.querySelectorAll('button')).find(b => /rate|review|star/i.test(b.innerText || b.getAttribute('aria-label') || ''));
          if (rateBtn) {
            await window.__guideUI.tapEl(rateBtn, 720, true);
            await new Promise(r => setTimeout(r, 1600));
          }
        })()`);
      });
    }

    if (shouldRecord('ai_chat_mobile', 4)) {
      state.orders = [buildDemoOrder(store, 'accepted', 'c1', 'TW-108')];
      state.ov++;
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await recordClip('ai_chat_mobile', SCENE_CLIP_DURATIONS['07a_ai_assistant'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 700));
          const chatBtn = document.querySelector('button[aria-label*="assistant" i], button[aria-label*="chat" i], button[title*="assistant" i]')
            || Array.from(document.querySelectorAll('button')).find(b => {
              const r = b.getBoundingClientRect();
              return r.bottom > window.innerHeight - 105 && r.right > window.innerWidth - 105 && r.width >= 44 && r.width <= 76;
            });
          if (chatBtn) {
            await window.__guideUI.tapEl(chatBtn, 750, true);
            await new Promise(r => setTimeout(r, 900));
          }
          const input = document.querySelector('input[placeholder*="ask" i], input[placeholder*="type" i], input[placeholder*="message" i], textarea');
          if (input) {
            await window.__guideUI.typeInto(input, 'Multi Venus shirts ko price ra delivery kati ho?', 55);
            await new Promise(r => setTimeout(r, 400));
          }
          const sendBtn = document.querySelector('button[type="submit"], button[aria-label*="send" i]');
          if (sendBtn) {
            await window.__guideUI.tapEl(sendBtn, 550, true);
            await new Promise(r => setTimeout(r, 2400));
          }
        })()`);
      });
    }

    if (shouldRecord('menu_drawer_desktop', 4)) {
      state.orders = [buildDemoOrder(store, 'accepted', 'c1', 'TW-108')];
      state.ov++;
      await loadApp('customer', { width: 1280, height: 720, scale: 1, mobile: false, portal: 'customer', screen: 'store' });
      await recordClip('menu_drawer_desktop', SCENE_CLIP_DURATIONS['07b_menu_tools'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 700));
          const menuBtn = document.querySelector('button[aria-label*="menu" i]') || document.querySelector('header button');
          if (menuBtn) {
            await window.__guideUI.tapEl(menuBtn, 700, true);
            await new Promise(r => setTimeout(r, 1100));
          }
          const drawerScroll = Array.from(document.querySelectorAll('.overflow-y-auto')).find(el => el.getBoundingClientRect().left < 100 && el.scrollHeight > el.clientHeight + 20);
          if (drawerScroll) {
            await window.__guideUI.smoothScrollEl(drawerScroll, drawerScroll.scrollHeight, 2200);
            await new Promise(r => setTimeout(r, 1000));
            await window.__guideUI.smoothScrollEl(drawerScroll, 0, 1500);
          }
          const guideBtn = document.querySelector('[data-testid="menu-guide-video-btn"]');
          if (guideBtn) await window.__guideUI.tapEl(guideBtn, 750, false);
          await new Promise(r => setTimeout(r, 1200));
        })()`);
      });
    }

    if (shouldRecord('menu_drawer_mobile', 4)) {
      state.orders = [buildDemoOrder(store, 'accepted', 'c1', 'TW-108')];
      state.ov++;
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await recordClip('menu_drawer_mobile', SCENE_CLIP_DURATIONS['07b_menu_tools'], async () => {
        await evalJs(`(async () => {
          await new Promise(r => setTimeout(r, 600));
          const menuBtn = document.querySelector('button[aria-label*="menu" i]') || document.querySelector('header button');
          if (menuBtn) {
            await window.__guideUI.tapEl(menuBtn, 680, true);
            await new Promise(r => setTimeout(r, 900));
          }
          const drawerScroll = Array.from(document.querySelectorAll('.overflow-y-auto')).find(el => el.getBoundingClientRect().left < 80 && el.scrollHeight > el.clientHeight + 20);
          if (drawerScroll) {
            await window.__guideUI.smoothScrollEl(drawerScroll, drawerScroll.scrollHeight * 0.6, 1400);
            await new Promise(r => setTimeout(r, 800));
          }
          // Toggle Dark Mode live and switch back to Light Mode so viewers see it in action!
          const themeBtn = Array.from(document.querySelectorAll('button')).find(b => /dark mode|light mode|theme/i.test(b.innerText || ''));
          if (themeBtn) {
            await window.__guideUI.tapEl(themeBtn, 650, true);
            await new Promise(r => setTimeout(r, 1500));
            await window.__guideUI.tapEl(themeBtn, 450, true);
            await new Promise(r => setTimeout(r, 800));
          }
          const guideBtn = document.querySelector('[data-testid="menu-guide-video-btn"]');
          if (guideBtn) {
            await window.__guideUI.tapEl(guideBtn, 720, false);
            await new Promise(r => setTimeout(r, 1200));
          }
        })()`);
      });
    }

    if (shouldRecord('closing_desktop', 4)) {
      state.orders = [];
      await loadApp('customer', { width: 1280, height: 720, scale: 1, mobile: false, portal: 'customer', screen: 'store' });
      await recordClip('closing_desktop', SCENE_CLIP_DURATIONS['07c_closing'], async () => {
        await evalJs(`(async () => {
          window.__guideUI.hide();
          await new Promise(r => setTimeout(r, 600));
          await window.__guideUI.smoothScrollWindow(820, 4200);
          await new Promise(r => setTimeout(r, 900));
          await window.__guideUI.smoothScrollWindow(0, 3200);
          await new Promise(r => setTimeout(r, 800));
        })()`);
      });
    }

    if (shouldRecord('closing_mobile', 4)) {
      state.orders = [];
      await loadApp('customer', { width: 390, height: 844, scale: 1.5, mobile: true, portal: 'customer', screen: 'store' });
      await recordClip('closing_mobile', SCENE_CLIP_DURATIONS['07c_closing'], async () => {
        await evalJs(`(async () => {
          window.__guideUI.hide();
          await new Promise(r => setTimeout(r, 600));
          await window.__guideUI.smoothScrollWindow(900, 4200);
          await new Promise(r => setTimeout(r, 900));
          await window.__guideUI.smoothScrollWindow(0, 3200);
          await new Promise(r => setTimeout(r, 800));
        })()`);
      });
    }

    console.log('[live-rec] Group complete!');
  } finally {
    if (cdp) cdp.close();
    try {
      chrome.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
}

run().catch((err) => {
  console.error('[live-rec] Fatal error:', err);
  process.exit(1);
});
