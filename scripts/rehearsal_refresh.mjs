// Real server + real browser (Playwright Chromium): page refresh keeps you in your hub, preserves tab/search/scroll,
// and clears saved screen & view state when a session expires or logs out.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { signup } from './lib/rehearsal_signup.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ref-'));
const PORT = 3193, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => {
  const r = await fetch(B + p, {
    method: m,
    headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  let j = null; try { j = await r.json(); } catch {}
  return { s: r.status, j };
};
const env = {
  ...process.env,
  DATA_DIR: path.join(T, 'data'),
  CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'),
  OPS_DURABLE_DIR: path.join(T, 'cloud'),
  PORT: String(PORT),
  NODE_ENV: 'production',
  OWNER_PASSWORD: 'ownerpass1',
  SERVICE_PASSKEY: 'svcpass1',
  OPS_SENTINEL: 'off',
  OPS_NIGHTLY: 'off',
  ORDER_GAP_SECONDS: '0'
};
let child;
const start = async () => {
  child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(B + '/api/health')).ok) return; } catch {}
    await sleep(500);
  }
  throw new Error('server did not start');
};
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(600); };
const done = async (code) => {
  await stop();
  try { fs.rmSync(T, { recursive: true, force: true }); } catch {}
  process.exit(code);
};

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('ERROR: playwright is not installed (run `npm install --no-save playwright && npx playwright install chromium`)');
  await done(1);
}

try {
  await start();
  const login = async (role, id, password) => (await call('POST', '/api/auth/login', { role, id, password })).j?.token;
  const seedTok = await login('owner', 'owner', 'ownerpass1');
  // Seed enough products so Owner Hub and Customer Shop are taller than the mobile viewport and scroll position is meaningful
  const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const groups = Array.from({ length: 20 }, (_, i) => ({
    id: `rg-${i + 1}`,
    name: `Refresh Item ${i + 1}`,
    category: 'men',
    gender: 'men',
    defaultPrice: 999 + i * 50,
    items: [{
      id: `rp-${i + 1}`,
      name: `Refresh Item ${i + 1}`,
      price: 999 + i * 50,
      category: 'men',
      gender: 'men',
      availableSizes: ['M', 'L'],
      imageUrl: TINY_PNG,
      images: [TINY_PNG]
    }]
  }));
  const seedRes = await call('PUT', '/api/groups', { groups }, seedTok);
  if (seedRes.s !== 200) throw new Error(`seed groups failed (${seedRes.s}): ${JSON.stringify(seedRes.j)}`);
  await call('POST', '/api/auth/logout', {}, seedTok);

  const custPhone = '9800000055';
  const custReg = await signup(call, { name: 'Ram Shop', phone: custPhone, district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
  ok(Boolean(custReg.j?.ok), 'test customer signed up');

  const browser = await chromium.launch();
  const open = async (authSpec, portal, screen) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    if (authSpec?.kind === 'staff') {
      const r = await ctx.request.post(B + '/api/auth/login', {
        data: { role: authSpec.role, id: authSpec.id, password: authSpec.password },
        headers: { Origin: B }
      });
      if (!r.ok()) throw new Error(`staff login failed (${r.status()})`);
    } else if (authSpec?.kind === 'customer') {
      const r = await ctx.request.post(B + '/api/customers/login', {
        data: { identifier: authSpec.phone, pin: '4827' },
        headers: { Origin: B }
      });
      if (!r.ok()) throw new Error(`customer login failed (${r.status()})`);
    }
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    if (portal || screen) {
      await page.addInitScript(([p, s]) => {
        try {
          if (sessionStorage.getItem('__seeded')) return;
          sessionStorage.setItem('__seeded', '1');
          if (p) localStorage.setItem('np_active_portal_v1', p);
          if (s) localStorage.setItem('np_screen_v1', s);
        } catch {}
      }, [portal, screen]);
    }
    await page.goto(B + '/');
    await page.waitForTimeout(2200);
    await page.reload();
    await page.waitForTimeout(2200);
    return { ctx, page };
  };

  const text = async (pg) => await pg.evaluate(() => document.body.innerText);

  // 1. Owner Hub survives refresh & second refresh
  {
    const { ctx, page } = await open({ kind: 'staff', role: 'owner', id: 'owner', password: 'ownerpass1' }, 'owner', 'store');
    let hasOwner = (await page.locator('button[aria-label="Owner Profile"]').count()) > 0;
    let t = await text(page);
    ok(hasOwner && !/Opening your page/.test(t), 'owner: after a refresh the Owner Hub is still there');
    await page.reload(); await page.waitForTimeout(2200);
    hasOwner = (await page.locator('button[aria-label="Owner Profile"]').count()) > 0;
    ok(hasOwner, 'owner: a second refresh also stays');

    // Owner search text & scroll position survive refresh, and view state is cleared on logout
    await page.locator('input[placeholder*="Search products"]').first().fill('Refresh Item 1');
    await page.waitForTimeout(500);
    await page.reload(); await page.waitForTimeout(2200);
    ok((await page.locator('input[placeholder*="Search products"]').first().inputValue()) === 'Refresh Item 1', 'owner: search text is kept after a refresh');

    await page.locator('input[placeholder*="Search products"]').first().fill('');
    await page.waitForTimeout(600);
    const ownerPre = await page.evaluate(() => {
      window.scrollTo({ top: 450, left: 0, behavior: 'instant' });
      return { beforeY: Math.round(window.scrollY), scrollH: document.documentElement.scrollHeight, innerH: window.innerHeight };
    });
    await page.waitForTimeout(400);
    const ownerSaved = await page.evaluate(() => sessionStorage.getItem('np_view_scroll_owner'));
    await page.reload(); await page.waitForTimeout(2500);
    const ownerPost = await page.evaluate(() => ({ y: Math.round(window.scrollY), scrollH: document.documentElement.scrollHeight }));
    ok(Math.abs(ownerPost.y - ownerPre.beforeY) < 80 && ownerPre.beforeY >= 200, `owner: scroll position is kept after a refresh (before=${ownerPre.beforeY}, saved=${ownerSaved}, after=${ownerPost.y}, scrollH=${ownerPre.scrollH}/${ownerPost.scrollH})`);

    const ownerViewKeys = () => page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('np_view_own_') || k === 'np_view_scroll_owner'));
    ok((await ownerViewKeys()).length > 0, 'the owner view spot is saved while signed in');
    await ctx.request.post(B + '/api/auth/logout', { headers: { Origin: B } });
    await page.reload(); await page.waitForTimeout(2200);
    ok((await page.locator('button[aria-label="Owner Profile"]').count()) === 0, 'after logout a refresh does not open the Owner Hub');
    ok((await ownerViewKeys()).length === 0, 'the saved owner view spot is forgotten after logout');
    await ctx.close();
  }

  // 2. Manager Hub survives refresh + keeps Stock Pending tab & search text
  {
    const { ctx, page } = await open({ kind: 'staff', role: 'service', id: 'manager', password: 'svcpass1' }, 'service', 'store');
    const t = await text(page);
    ok(/Stock Pending/i.test(t), 'manager: after a refresh the Manager Hub is still there');

    await page.getByRole('button', { name: /Stock Pending/i }).first().click();
    await page.locator('input[placeholder*="Search token"]').first().fill('abc');
    await page.waitForTimeout(600);
    await page.reload(); await page.waitForTimeout(2400);
    const pressed = await page.getByRole('button', { name: /Stock Pending/i }).first().getAttribute('aria-pressed');
    const q = await page.locator('input[placeholder*="Search token"]').first().inputValue();
    ok(pressed === 'true' && q === 'abc', `manager: Stock Pending tab and search text stay after refresh (pressed=${pressed}, q=${q})`);
    await ctx.close();
  }

  // 3. Customer Shop survives refresh + keeps scroll position
  {
    const { ctx, page } = await open({ kind: 'customer', phone: custPhone }, 'customer', 'store');
    const hasCust = (await page.locator('button[aria-label="Customer Profile"]').count()) > 0;
    const t = await text(page);
    ok(hasCust && /CATEGORIES/i.test(t) && !/Opening your page/.test(t), 'customer: after a refresh the shop is still there');

    const custPre = await page.evaluate(() => {
      window.scrollTo({ top: 450, left: 0, behavior: 'instant' });
      return { beforeY: Math.round(window.scrollY), scrollH: document.documentElement.scrollHeight, innerH: window.innerHeight };
    });
    await page.waitForTimeout(400);
    const custSaved = await page.evaluate(() => sessionStorage.getItem('np_view_scroll_customer'));
    await page.reload(); await page.waitForTimeout(2500);
    const custPost = await page.evaluate(() => ({ y: Math.round(window.scrollY), scrollH: document.documentElement.scrollHeight }));
    ok(Math.abs(custPost.y - custPre.beforeY) < 80 && custPre.beforeY >= 200, `customer: shop scroll position is kept after a refresh (before=${custPre.beforeY}, saved=${custSaved}, after=${custPost.y}, scrollH=${custPre.scrollH}/${custPost.scrollH})`);
    await ctx.close();
  }

  // 4. Stale / unauthenticated saved screen redirects to welcome screen and clears np_screen_v1
  {
    const { ctx, page } = await open(null, 'owner', 'store');
    const hasOwner = (await page.locator('button[aria-label="Owner Profile"]').count()) > 0;
    const hasSignIn = (await page.getByRole('button', { name: /sign in/i }).count()) > 0;
    ok(!hasOwner && hasSignIn, 'an expired/missing login goes to the welcome screen');
    ok((await page.evaluate(() => localStorage.getItem('np_screen_v1'))) === null, '... and the saved screen is cleared');
    await ctx.close();
  }

  // 5. First visit starts cleanly on welcome screen
  {
    const { ctx, page } = await open(null, null, null);
    const t = await text(page);
    ok((await page.getByRole('button', { name: /sign in/i }).count()) > 0 && !/Opening your page/.test(t), 'a first visit starts on the welcome screen');
    await ctx.close();
  }

  await browser.close();
} catch (e) {
  console.log('ERROR', e);
  fail++;
}
console.log('\n' + pass + ' passed, ' + fail + ' failed');
await done(fail ? 1 : 0);
