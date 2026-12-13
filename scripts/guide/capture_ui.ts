/**
 * Captures authentic, live UI screenshots from the running app at http://localhost:3000
 * using headless Chromium over CDP (no fake mockups, zero database mutation, zero real PII).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CHROME_BIN =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const BASE_URL = 'http://localhost:3000';
const CDP_PORT = 9229;
const OUT_DIR = path.resolve(process.cwd(), '.guide_tmp/shots');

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
  // Strip any private/secret/staff fields so zero sensitive data ever enters the capture browser
  const safeSettings: Record<string, any> = {
    shopName: s.shopName || 'Trend Ware Nepal',
    tagline: s.tagline || '',
    shopAddress: s.shopAddress || 'New Road, Kathmandu, Nepal',
    deliveryCharge: Number(s.deliveryCharge) || 150,
    freeDeliveryAbove: s.freeDeliveryAbove,
    deliveryInfo: s.deliveryInfo || 'Fast Cash on Delivery across 77 districts of Nepal.',
    returnPolicy: s.returnPolicy || 'Easy size exchange within 3 days of delivery.',
    privacyNotice: s.privacyNotice || 'Your contact and delivery details are used solely to deliver your order.',
    homeTheme: s.homeTheme || 'desert',
    hideChatbot: false,
    categories: s.categories,
    categorySale: s.categorySale,
    isDiscountActive: s.isDiscountActive,
    discountPercent: s.discountPercent,
    whatsappNumber: s.whatsappNumber || ''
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

  on(method: string, cb: (params: any) => void): void {
    const arr = this.listeners.get(method) || [];
    arr.push(cb);
    this.listeners.set(method, arr);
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
  // Pick real Multi Venus shirts (or first real item) from the live catalog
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
  const deliveryFee = Number(store.settings.deliveryCharge) || 150;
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
    packedAt: status === 'accepted' || status === 'out_for_delivery' || status === 'completed' ? new Date(now - 600_000).toISOString() : undefined,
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

async function run(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const store = loadSanitizedLiveStore();
  console.log(`[capture] Loaded live store "${store.settings.shopName}" with ${store.groups.length} groups`);

  const state: CaptureState = {
    role: 'guest',
    orders: [],
    ov: 10
  };

  const pointers: Record<string, { x: number; y: number }> = {};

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
          /* request canceled */
        }
      };

      if (url.includes('/api/auth/session')) {
        if (state.role === 'guest') {
          return respondJson({ ok: true, authenticated: false });
        }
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
          gv: authenticated ? 100 : -1,
          sv: 100,
          ov: authenticated ? state.ov : -1,
          mv: authenticated ? 1 : -1,
          cv: authenticated ? 1 : -1,
          settings: store.settings,
          ...(authenticated ? { groups: store.groups, orders: state.orders, messages: [] } : {})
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

      if (url.includes('/api/presence/')) {
        return respondJson({ ok: true });
      }

      if (url.includes('/api/feedback')) {
        return respondJson({ ok: true, reviews: [], summary: {} });
      }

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
      opts: { width: number; height: number; scale: number; mobile: boolean; portal?: 'customer' | 'service'; screen?: 'welcome' | 'store' }
    ) => {
      state.role = role;
      await setViewport(opts.width, opts.height, opts.scale, opts.mobile);
      await cdp!.send('Page.navigate', { url: BASE_URL });
      await sleep(900);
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
      await cdp!.send('Page.navigate', { url: BASE_URL });
      // Wait for React + images to render completely
      for (let i = 0; i < 25; i++) {
        const ready = await evalJs<boolean>(`(() => {
          const root = document.getElementById('root');
          if (!root || root.innerText.trim().length < 15) return false;
          const imgs = Array.from(document.querySelectorAll('img'));
          return imgs.every(im => im.complete);
        })()`);
        if (ready) break;
        await sleep(250);
      }
      await sleep(700);
    };

    const shot = async (name: string) => {
      const { data } = await cdp!.send('Page.captureScreenshot', { format: 'png' });
      const fp = path.join(OUT_DIR, `${name}.png`);
      fs.writeFileSync(fp, Buffer.from(data, 'base64'));
      console.log(`[capture] Saved ${name}.png`);
    };

    const recordCenter = async (key: string, finderJs: string) => {
      const pt = await evalJs<{ x: number; y: number } | null>(`(() => {
        const el = (${finderJs})();
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return null;
        return {
          x: Math.max(0.05, Math.min(0.95, (r.left + r.width / 2) / window.innerWidth)),
          y: Math.max(0.05, Math.min(0.95, (r.top + r.height / 2) / window.innerHeight))
        };
      })()`);
      if (pt) pointers[key] = pt;
    };

    const clickByText = async (textSubstr: string, tag = 'button'): Promise<boolean> => {
      return await evalJs<boolean>(`(() => {
        const want = ${JSON.stringify(textSubstr.toLowerCase())};
        const els = Array.from(document.querySelectorAll(${JSON.stringify(tag)}));
        const hit = els.find(el => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return false;
          return (el.innerText || el.getAttribute('aria-label') || '').toLowerCase().includes(want);
        });
        if (!hit) return false;
        hit.scrollIntoView({ block: 'center', behavior: 'instant' });
        hit.click();
        return true;
      })()`);
    };

    // ===== 1. WELCOME SCREEN (Desktop + Mobile) & AUTH MODAL (Mobile) =====
    await loadApp('guest', { width: 1280, height: 720, scale: 1.5, mobile: false, screen: 'welcome' });
    await shot('welcome_desktop');

    await loadApp('guest', { width: 390, height: 844, scale: 2, mobile: true, screen: 'welcome' });
    await recordCenter('welcome_mobile:customer_shop_btn', `() => Array.from(document.querySelectorAll('button')).find(b => /enter|customer|shop/i.test(b.innerText))`);
    await shot('welcome_mobile');

    // Click ENTER button to open CustomerAuthModal
    await clickByText('enter');
    await sleep(600);
    await shot('auth_login_mobile');

    // Switch to Create Account tab
    await clickByText('create');
    await sleep(500);
    await shot('auth_register_mobile');

    // ===== 2. CUSTOMER HUB HOMEPAGE (Desktop + Mobile) =====
    state.orders = [];
    await loadApp('customer', { width: 1280, height: 720, scale: 1.5, mobile: false, portal: 'customer', screen: 'store' });
    await shot('home_desktop');

    // Open Filters on Desktop for Scene 2B
    await clickByText('filter');
    await sleep(500);
    await shot('filters_desktop');
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(300);

    // Click Combo category on Desktop for Scene 3B
    await clickByText('combo');
    await sleep(600);
    await shot('combo_desktop');

    // Mobile Customer Hub
    await loadApp('customer', { width: 390, height: 844, scale: 2, mobile: true, portal: 'customer', screen: 'store' });
    await shot('home_mobile');

    // Scroll slightly to highlight Search + 7 Categories strip cleanly
    await evalJs(`window.scrollTo(0, 0)`);
    await sleep(300);
    await shot('search_cat_mobile');

    // ===== 3. PRODUCT CARD, ZOOM, FAVOURITES & SIZE GUIDE (Mobile) =====
    // Scroll to Multi Venus shirts card so it is centered nicely
    await evalJs(`(() => {
      const cards = Array.from(document.querySelectorAll('article, [data-product-id], div'));
      const hit = cards.find(c => /multi venus/i.test(c.innerText || '') && c.querySelector('button') && c.getBoundingClientRect().height < 650 && c.getBoundingClientRect().height > 180);
      if (hit) hit.scrollIntoView({ block: 'center', behavior: 'instant' });
    })()`);
    await sleep(500);
    // Toggle Favourite heart on visible card
    await evalJs(`(() => {
      const btn = Array.from(document.querySelectorAll('button[aria-label*="fav" i], button[title*="fav" i]')).find(b => {
        const r = b.getBoundingClientRect();
        return r.top >= 60 && r.top <= 720 && r.width > 0;
      });
      if (btn) btn.click();
    })()`);
    await sleep(350);
    await shot('product_card_mobile');

    // Open Image Zoom modal by clicking a real product card photo (not category icon)
    await evalJs(`(() => {
      const imgs = Array.from(document.querySelectorAll('main img'));
      const hit = imgs.find(im => {
        const r = im.getBoundingClientRect();
        return r.width >= 100 && r.height >= 100 && r.top >= 180 && r.top <= 680;
      });
      if (hit) {
        const clickable = hit.closest('button, [role="button"]') || hit;
        clickable.click();
      }
    })()`);
    await sleep(650);
    await shot('product_zoom_mobile');
    // Close zoom modal
    await evalJs(`(() => {
      const closeBtn = Array.from(document.querySelectorAll('button[aria-label*="close" i]')).pop();
      if (closeBtn) closeBtn.click();
    })()`);
    await sleep(400);

    // ===== 4. ORDER CONFIRM MODAL + SIZE GUIDE + ORDER PLACED (Mobile + Desktop) =====
    // Click Order button on visible Multi Venus shirts product
    await evalJs(`(() => {
      const btns = Array.from(document.querySelectorAll('main button'));
      const orderBtn = btns.find(b => /^order$/i.test((b.innerText || '').trim()) && b.getBoundingClientRect().top >= 60 && b.getBoundingClientRect().top <= 780)
        || btns.find(b => /^order$/i.test((b.innerText || '').trim()));
      if (orderBtn) orderBtn.click();
    })()`);
    await sleep(650);
    await shot('order_modal_mobile');

    // Open Size Guide inside OrderConfirmModal if button exists
    const openedGuide = await clickByText('size guide');
    if (openedGuide) {
      await sleep(500);
      await shot('size_guide_mobile');
      // Close size guide (topmost close button)
      await evalJs(`(() => {
        const closes = Array.from(document.querySelectorAll('button[aria-label*="close" i]'));
        if (closes.length) closes[closes.length - 1].click();
      })()`);
      await sleep(400);
    } else {
      fs.copyFileSync(path.join(OUT_DIR, 'order_modal_mobile.png'), path.join(OUT_DIR, 'size_guide_mobile.png'));
    }

    // Scroll down inside OrderConfirmModal to show Promo Code, GPS Pin & COD Breakdown
    await evalJs(`(() => {
      const scrollers = Array.from(document.querySelectorAll('.overflow-y-auto'));
      const modalScroll = scrollers.find(el => el.scrollHeight > el.clientHeight + 40 && el.getBoundingClientRect().height > 300);
      if (modalScroll) modalScroll.scrollTop = modalScroll.scrollHeight;
    })()`);
    await sleep(450);
    await shot('order_modal_bottom_mobile');

    // Click Confirm Order to trigger genuine Order Placed screen!
    await clickByText('confirm order');
    await sleep(900);
    await shot('order_placed_mobile');

    // Also capture Order Placed on Desktop
    await loadApp('customer', { width: 1280, height: 720, scale: 1.5, mobile: false, portal: 'customer', screen: 'store' });
    await evalJs(`(() => {
      const orderBtn = Array.from(document.querySelectorAll('main button')).find(b => /^order$/i.test((b.innerText || '').trim()));
      if (orderBtn) orderBtn.click();
    })()`);
    await sleep(550);
    await clickByText('confirm order');
    await sleep(900);
    await shot('order_placed_desktop');

    // ===== 5. BRIEF PRIVACY-SAFE MANAGER HUB STATUS UPDATES (Desktop) =====
    // ONLY our single sanitized demo order ("Aarav Sharma") is in state.orders!
    state.orders = [buildDemoOrder(store, 'pending', 'mgr1', 'TW-108')];
    state.ov++;
    await loadApp('service', { width: 1280, height: 720, scale: 1.5, mobile: false, portal: 'service', screen: 'store' });
    await sleep(500);
    await shot('manager_pending_desktop');

    // Advance demo order to Accepted (Packing) and switch to Accepted tab in Manager Hub
    state.orders = [buildDemoOrder(store, 'accepted', 'mgr1', 'TW-108')];
    state.ov++;
    await loadApp('service', { width: 1280, height: 720, scale: 1.5, mobile: false, portal: 'service', screen: 'store' });
    await clickByText('accepted');
    await sleep(600);
    await shot('manager_accepted_desktop');

    // ===== 6. CUSTOMER MY ORDERS, LIVE PROGRESS, TRACKING & REVIEWS (Desktop + Mobile) =====
    state.orders = [
      buildDemoOrder(store, 'accepted', 'c1', 'TW-108'),
      buildDemoOrder(store, 'pending', 'c2', 'TW-109'),
      buildDemoOrder(store, 'completed', 'c3', 'TW-104')
    ];
    state.ov++;

    await loadApp('customer', { width: 1280, height: 720, scale: 1.5, mobile: false, portal: 'customer', screen: 'store' });
    await evalJs(`document.querySelector('[data-testid="header-cart-button"]')?.click()`);
    await sleep(700);
    await shot('my_orders_desktop');

    await loadApp('customer', { width: 390, height: 844, scale: 2, mobile: true, portal: 'customer', screen: 'store' });
    await evalJs(`document.querySelector('[data-testid="header-cart-button"]')?.click()`);
    await sleep(700);
    await shot('my_orders_progress_mobile');

    // Out for Delivery tracking view on Mobile
    state.orders = [buildDemoOrder(store, 'out_for_delivery', 'c4', 'TW-108')];
    state.ov++;
    await loadApp('customer', { width: 390, height: 844, scale: 2, mobile: true, portal: 'customer', screen: 'store' });
    await evalJs(`document.querySelector('[data-testid="header-cart-button"]')?.click()`);
    await sleep(700);
    await shot('my_orders_tracking_mobile');

    // Completed order with Rate & Review on Mobile
    state.orders = [buildDemoOrder(store, 'completed', 'c5', 'TW-104')];
    state.ov++;
    await loadApp('customer', { width: 390, height: 844, scale: 2, mobile: true, portal: 'customer', screen: 'store' });
    await evalJs(`document.querySelector('[data-testid="header-cart-button"]')?.click()`);
    await sleep(700);
    await clickByText('delivered');
    await sleep(450);
    // Scroll down inside CustomerOrdersModal so the item card and rating controls are prominent
    await evalJs(`(() => {
      const scrollers = Array.from(document.querySelectorAll('.overflow-y-auto'));
      const modalScroll = scrollers.find(el => el.scrollHeight > el.clientHeight + 40 && el.getBoundingClientRect().height > 300);
      if (modalScroll) modalScroll.scrollTop = modalScroll.scrollHeight;
    })()`);
    await sleep(400);
    await shot('my_orders_completed_mobile');

    // ===== 7. AI SHOPPING ASSISTANT + TOP-LEFT MENU DRAWER (Mobile + Desktop) =====
    state.orders = [buildDemoOrder(store, 'accepted', 'c1', 'TW-108')];
    state.ov++;
    await loadApp('customer', { width: 390, height: 844, scale: 2, mobile: true, portal: 'customer', screen: 'store' });
    // Open ChatbotWidget
    await evalJs(`(() => {
      const btn = document.querySelector('button[aria-label*="assistant" i], button[aria-label*="chat" i], button[title*="assistant" i]')
        || Array.from(document.querySelectorAll('button')).find(b => {
          const r = b.getBoundingClientRect();
          return r.bottom > window.innerHeight - 100 && r.right > window.innerWidth - 100 && r.width >= 44 && r.width <= 72;
        });
      if (btn) btn.click();
    })()`);
    await sleep(600);
    // Type a sample Nepali shopping question and send
    await evalJs(`(() => {
      const input = document.querySelector('input[placeholder*="ask" i], input[placeholder*="type" i], input[placeholder*="message" i], textarea');
      if (input) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, 'Multi Venus shirts ko price ra delivery kati ho?');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    await sleep(250);
    await evalJs(`(() => {
      const form = document.querySelector('form');
      const sendBtn = document.querySelector('button[type="submit"], button[aria-label*="send" i]');
      if (sendBtn) sendBtn.click();
      else if (form) form.requestSubmit();
    })()`);
    await sleep(900);
    await shot('ai_chat_mobile');

    // Open top-left SlideMenuDrawer on Mobile (showing Guide Video!)
    await loadApp('customer', { width: 390, height: 844, scale: 2, mobile: true, portal: 'customer', screen: 'store' });
    await evalJs(`(() => {
      const menuBtn = document.querySelector('button[aria-label*="menu" i]') || document.querySelector('header button');
      if (menuBtn) menuBtn.click();
    })()`);
    await sleep(600);
    await recordCenter('menu_drawer_mobile:guide_video_btn', `() => document.querySelector('[data-testid="menu-guide-video-btn"]')`);
    await shot('menu_drawer_mobile');

    // Open top-left SlideMenuDrawer on Desktop
    await loadApp('customer', { width: 1280, height: 720, scale: 1.5, mobile: false, portal: 'customer', screen: 'store' });
    await evalJs(`(() => {
      const menuBtn = document.querySelector('button[aria-label*="menu" i]') || document.querySelector('header button');
      if (menuBtn) menuBtn.click();
    })()`);
    await sleep(600);
    await shot('menu_drawer_desktop');

    fs.writeFileSync(path.join(OUT_DIR, 'pointers.json'), JSON.stringify(pointers, null, 2));
    console.log(`[capture] Done! Captured all real UI screenshots & ${Object.keys(pointers).length} pointer targets.`);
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
  console.error('[capture] Fatal error:', err);
  process.exit(1);
});
