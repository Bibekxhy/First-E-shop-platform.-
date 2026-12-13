// REHEARSAL-SKIP: needs a real browser (playwright); not set up in the rehearsal run yet
// Real server: refresh keeps you in your hub (real server + real app in a browser).
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ref-'));
const PORT = 3193, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0' };
let child;
const start = async () => { child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true }); for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch {} await sleep(500); } };
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(800); };
const done = async (code) => { await stop(); process.exit(code); };
import { createRequire } from 'node:module';
import { signup } from './lib/rehearsal_signup.mjs';
const req = createRequire('/tmp/h/x.cjs');
const { chromium } = req('playwright');
const html = fs.readFileSync('/tmp/h/refresh.html', 'utf8');
try {
  await start();
  const login = async (role, id, password) => (await call('POST', '/api/auth/login', { role, id, password })).j?.token;
  const o = await login('owner', 'owner', 'ownerpass1'), m = await login('service', 'manager', 'svcpass1');
  const cust = (await signup(call, { name: 'Ram Shop', phone: '9800000055', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' })).j;
  const browser = await chromium.launch();
  const open = async (tok, portal, screen) => {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await page.route(B + '/', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: html }));
    // the person's browser already holds these values before the page first loads
    await page.addInitScript(([t, p, s]) => { try { if (sessionStorage.getItem('__seeded')) return; sessionStorage.setItem('__seeded', '1'); if (t) sessionStorage.setItem('np_session_token', t); if (p) localStorage.setItem('np_active_portal_v1', p); if (s) localStorage.setItem('np_screen_v1', s); } catch (e) {} }, [tok, portal, screen]);
    await page.goto(B + '/'); await page.waitForTimeout(2500);
    await page.reload(); await page.waitForTimeout(2500); // the refresh
    return page;
  };
  const text = async (pg) => await pg.evaluate(() => document.body.innerText);
  let pg = await open(o, 'owner', 'store');
  let t = await text(pg);
  ok(/Group Upload/.test(t) && !/Opening your page/.test(t), 'owner: after a refresh the Owner Hub is still there');
  await pg.reload(); await pg.waitForTimeout(2500); t = await text(pg);
  ok(/Group Upload/.test(t), 'owner: a second refresh also stays');
  pg = await open(m, 'service', 'store'); t = await text(pg);
  ok(/Stock pending/.test(t), 'manager: after a refresh the Manager Hub is still there');
  pg = await open(cust.token, 'customer', 'store'); t = await text(pg);
  ok(/Categories/.test(t) && !/Opening your page/.test(t) && !/WELL? ?COME/i.test(t), 'customer: after a refresh the shop is still there');
  pg = await open('badtoken', 'owner', 'store'); t = await text(pg);
  ok(!/Group Upload/.test(t) && /Owner|Manager|Customer/i.test(t), 'a wrong or expired login goes to the welcome screen');
  ok(await pg.evaluate(() => localStorage.getItem('np_screen_v1')) === null, '... and the saved screen is cleared');
  pg = await open(o, 'owner', 'store');
  await call('POST', '/api/auth/logout', {}, o);
  await pg.reload(); await pg.waitForTimeout(2500); t = await text(pg);
  ok(!/Group Upload/.test(t), 'after logout a refresh does not open the hub');
  pg = await open(null, null, null); t = await text(pg);
  ok(!/Group Upload|Opening your page/.test(t), 'a first visit still starts on the welcome screen');
  // the exact spot inside a hub (fresh logins: the logout test above ended the first owner login)
  const o2 = await login('owner', 'owner', 'ownerpass1'), o3 = await login('owner', 'owner', 'ownerpass1');
  const spot = async (tok, portal, name, act, check) => {
    const pg = await open(tok, portal, 'store');
    await act(pg); await pg.waitForTimeout(700);
    await pg.reload(); await pg.waitForTimeout(3000);
    ok(await check(pg), name);
    return pg;
  };
  await spot(m, 'service', 'manager: the Stock pending tab and search text are still there after a refresh',
    async (pg) => { await pg.getByRole('button', { name: /Stock pending/ }).click(); await pg.locator('input[type=search], input[placeholder*="earch"]').first().fill('abc'); },
    async (pg) => (await pg.getByRole('button', { name: /Stock pending/ }).getAttribute('class') || '').includes('ring-2') && (await pg.locator('input[placeholder*="earch"]').first().inputValue()) === 'abc');
  await spot(o2, 'owner', 'owner: the search text is still there after a refresh',
    async (pg) => { await pg.locator('input[placeholder*="earch"]').first().fill('jeans'); },
    async (pg) => (await pg.locator('input[placeholder*="earch"]').first().inputValue()) === 'jeans');
  await spot(o2, 'owner', 'owner: the scroll position is kept after a refresh',
    async (pg) => { await pg.evaluate(() => window.scrollTo(0, 600)); },
    async (pg) => Math.abs((await pg.evaluate(() => window.scrollY)) - 600) < 40);
  await spot(cust.token, 'customer', 'customer: the shop scroll position is kept after a refresh',
    async (pg) => { await pg.evaluate(() => window.scrollTo(0, 500)); },
    async (pg) => Math.abs((await pg.evaluate(() => window.scrollY)) - 500) < 40);
  const lg = await open(o2, 'owner', 'store');
  await lg.locator('input[placeholder*="earch"]').first().fill('keepme'); await lg.waitForTimeout(500);
  ok((await lg.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('np_view_')).length)) > 0, 'the spot is saved while signed in');
  await call('POST', '/api/auth/logout', {}, o2); await lg.reload(); await lg.waitForTimeout(3000);
  ok((await lg.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('np_view_')).length)) === 0, 'the saved spot is forgotten when the login is gone');
  await browser.close();
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); await done(fail ? 1 : 0);
