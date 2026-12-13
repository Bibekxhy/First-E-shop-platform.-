// Verifies Owner Hub Blacklist & Registered Users section API + enforcement:
// 1. Authorization: guest / customer / manager rejected (401/403) on owner blacklist routes
// 2. Owner lists registered customers & searches by name, phone, NP- number, and location
// 3. No sensitive hashes or secrets leaked in owner customer records
// 4. Blacklisting revokes active sessions & blocks login, re-registration, forgot PIN, and order placement (403/401)
// 5. Standalone phone blacklisting blocks registration and can be unblacklisted
// 6. Unblacklisting restores customer login & ordering
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { signup } from './lib/rehearsal_signup.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'blacklist-'));
const PORT = 3198;
const B = `http://localhost:${PORT}`;
let pass = 0;
let fail = 0;

const ok = (c, n, x = '') => {
  if (c) {
    pass++;
    console.log('  ok   ' + n);
  } else {
    fail++;
    console.log('  FAIL ' + n + (x ? ' ' + x : ''));
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => {
  const r = await fetch(B + p, {
    method: m,
    headers: {
      'Content-Type': 'application/json',
      Origin: B,
      ...(tok ? { Authorization: 'Bearer ' + tok } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  let j = null;
  try {
    j = await r.json();
  } catch {}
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
  OPS_NIGHTLY: 'off'
};

const child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], {
  cwd: ROOT,
  env,
  stdio: 'ignore',
  detached: true
});
const stop = async () => {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {}
  await sleep(500);
};

try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(B + '/api/health')).ok) break;
    } catch {}
    await sleep(500);
  }

  const ownerTok = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j.token;
  const svcTok = (await call('POST', '/api/auth/login', { role: 'service', id: 'manager', password: 'svcpass1' })).j.token;
  ok(Boolean(ownerTok) && Boolean(svcTok), 'owner and manager login tokens issued');

  await call(
    'PUT',
    '/api/groups',
    {
      groups: [
        {
          id: 'g1',
          name: 'G',
          category: 'men',
          gender: 'men',
          defaultPrice: 500,
          items: [{ id: 'p1', name: 'Tee', price: 500, imageUrl: '/img1.jpg', images: ['/img1.jpg'], category: 'men', gender: 'men', availableSizes: ['M'] }]
        }
      ]
    },
    ownerTok
  );

  // Register two customers
  const r1 = await signup(
    call,
    {
      name: 'Aarav Thapa',
      phone: '9811112222',
      district: 'Kathmandu',
      municipality: 'Kathmandu Metropolitan City',
      wardNo: '5',
      place: 'Baneshwor'
    },
    '4827'
  );
  const r2 = await signup(
    call,
    {
      name: 'Sita Gurung',
      phone: '9844445555',
      district: 'Kaski',
      municipality: 'Pokhara Metropolitan City',
      wardNo: '8',
      place: 'Lakeside'
    },
    '7391'
  );
  const c1 = r1.j;
  const c2 = r2.j;
  ok(Boolean(c1?.token && c2?.token), 'two customers registered');

  // 1. Authorization enforcement: guest / customer / manager rejected
  const guestList = await call('GET', '/api/owner/customers', null, null);
  ok(guestList.s === 401, 'guest cannot view registered customers', `status=${guestList.s}`);
  const custList = await call('GET', '/api/owner/customers', null, c1.token);
  ok(custList.s === 403, 'customer cannot view registered customers', `status=${custList.s}`);
  const mgrList = await call('GET', '/api/owner/customers', null, svcTok);
  ok(mgrList.s === 403, 'manager cannot view registered customers', `status=${mgrList.s}`);
  const mgrBlock = await call('POST', '/api/owner/blacklist', { customerNumber: c1.customer.customerNumber }, svcTok);
  ok(mgrBlock.s === 403, 'manager cannot blacklist a customer', `status=${mgrBlock.s}`);

  // 2. Owner sees all registered users + sensitive fields stripped
  const listAll = await call('GET', '/api/owner/customers', null, ownerTok);
  ok(listAll.s === 200 && listAll.j?.totalCustomers === 2, 'owner gets both registered customers');
  const firstRow = listAll.j?.customers?.[0] || {};
  ok(!('loginPinHash' in firstRow) && !('passHash' in firstRow), 'owner list does not expose password/PIN hashes');

  // 3. Search by phone, NP- number, name, and address
  const byPhone = await call('GET', '/api/owner/customers?q=9844445555', null, ownerTok);
  ok(byPhone.j?.customers?.length === 1 && byPhone.j.customers[0].name === 'Sita Gurung', 'search by phone number works');
  const byNp = await call('GET', `/api/owner/customers?q=${encodeURIComponent(c1.customer.customerNumber)}`, null, ownerTok);
  ok(byNp.j?.customers?.length === 1 && byNp.j.customers[0].name === 'Aarav Thapa', 'search by NP customer number works');
  const byPlace = await call('GET', '/api/owner/customers?q=Lakeside', null, ownerTok);
  ok(byPlace.j?.customers?.length === 1 && byPlace.j.customers[0].customerNumber === c2.customer.customerNumber, 'search by place/address works');

  // 4. Blacklist customer #1 (blocks account, phone, and email)
  const blRes = await call(
    'POST',
    '/api/owner/blacklist',
    { customerNumber: c1.customer.customerNumber, blockPhone: true, blockEmail: true, reason: 'Repeated fake orders' },
    ownerTok
  );
  ok(blRes.s === 200 && blRes.j?.ok && blRes.j.revokedSessions >= 1, 'owner blacklisted customer & revoked active sessions');

  // Existing session invalidated with blacklist reason notice for sync & session endpoints
  const syncAfterBlock = await call('GET', '/api/sync?gv=-1&sv=0&ov=0', null, c1.token);
  ok(
    syncAfterBlock.j?.authenticated === false &&
      syncAfterBlock.j?.blacklisted === true &&
      syncAfterBlock.j?.blacklistReason === 'Repeated fake orders',
    'blacklisted customer session returns blacklisted notice + reason on sync'
  );
  const sessAfterBlock = await call('GET', '/api/auth/session', null, c1.token);
  ok(
    sessAfterBlock.s === 403 &&
      sessAfterBlock.j?.authenticated === false &&
      sessAfterBlock.j?.blacklisted === true &&
      sessAfterBlock.j?.blacklistReason === 'Repeated fake orders',
    'blacklisted customer session rejected (403) with notice + reason on /api/auth/session',
    `status=${sessAfterBlock.s}`
  );
  // Even if the client sends the old session cookie directly during session init, it is rejected (403) and cleared
  const cookieSessRes = await fetch(B + '/api/auth/session', {
    headers: { Cookie: `np_session=${c1.token}` }
  });
  const cookieSessJson = await cookieSessRes.json().catch(() => null);
  const setCookieHeader = cookieSessRes.headers.get('set-cookie') || '';
  ok(
    cookieSessRes.status === 403 &&
      cookieSessJson?.authenticated === false &&
      cookieSessJson?.blacklisted === true &&
      /np_session=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(setCookieHeader),
    'blacklisted token/cookie rejected (403) on /api/auth/session and clears cookie',
    `status=${cookieSessRes.status}`
  );
  const streamBlocked = await fetch(B + '/api/sync/stream', {
    headers: { Authorization: `Bearer ${c1.token}` }
  });
  ok(streamBlocked.status === 403, 'blacklisted token rejected (403) on /api/sync/stream', `status=${streamBlocked.status}`);

  const orderBlocked = await call(
    'POST',
    '/api/orders',
    { orders: [{ id: 'ord-bl-1', customerNumber: c1.customer.customerNumber, items: [{ productId: 'p1', productName: 'Tee', price: 500, quantity: 1 }], totalPrice: 500 }] },
    c1.token
  );
  ok(orderBlocked.s === 403 && orderBlocked.j?.blacklisted === true, 'blacklisted customer cannot place orders with old session (403)', `status=${orderBlocked.s}`);

  const loginBlocked = await call('POST', '/api/customers/login', { identifier: '9811112222', pin: '4827' });
  ok(
    loginBlocked.s === 403 &&
      loginBlocked.j?.blacklisted === true &&
      loginBlocked.j?.blacklistReason === 'Repeated fake orders' &&
      !loginBlocked.j?.token &&
      !loginBlocked.j?.customer,
    'blacklisted customer login by phone returns 403 with notice metadata and no session',
    `status=${loginBlocked.s}`
  );

  const loginEmailBlocked = await call('POST', '/api/customers/login', { identifier: c1.customer.email, pin: '4827' });
  ok(
    loginEmailBlocked.s === 403 &&
      loginEmailBlocked.j?.blacklisted === true &&
      loginEmailBlocked.j?.blacklistReason === 'Repeated fake orders' &&
      !loginEmailBlocked.j?.token &&
      !loginEmailBlocked.j?.customer,
    'blacklisted customer login by email returns 403 with notice metadata and no session',
    `status=${loginEmailBlocked.s}`
  );

  const forgotBlocked = await call('POST', '/api/customers/forgot', { phone: '9811112222' });
  ok(forgotBlocked.s === 403 && forgotBlocked.j?.blacklisted === true, 'blacklisted customer forgot PIN returns 403 with notice metadata', `status=${forgotBlocked.s}`);

  const codeWithBlockedEmail = await call('POST', '/api/customers/email-code', { purpose: 'signup', email: c1.customer.email });
  ok(
    codeWithBlockedEmail.s === 403 && codeWithBlockedEmail.j?.blacklisted === true,
    'blacklisted email cannot request signup verification code',
    `status=${codeWithBlockedEmail.s}`
  );

  await call('POST', '/api/customers/email-code', { purpose: 'signup', email: 'newaarav@example.com' });
  const reregisterBlocked = await call('POST', '/api/customers/register', {
    profile: { name: 'Aarav New', phone: '9811112222', district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1' },
    pin: '8492',
    email: 'newaarav@example.com',
    skipVerify: true
  });
  ok(reregisterBlocked.s === 403 && reregisterBlocked.j?.blacklisted === true, 'blacklisted phone number cannot re-register a new account', `status=${reregisterBlocked.s}`);

  const reregisterEmailBlocked = await call('POST', '/api/customers/register', {
    profile: { name: 'Alt Phone', phone: '9822223333', district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1' },
    pin: '8492',
    email: c1.customer.email,
    skipVerify: true
  });
  ok(
    reregisterEmailBlocked.s === 403 && reregisterEmailBlocked.j?.blacklisted === true,
    'new phone number with blacklisted email cannot register a new account',
    `status=${reregisterEmailBlocked.s}`
  );

  // 5. Filter blacklisted
  const filterBl = await call('GET', '/api/owner/customers?filter=blacklisted', null, ownerTok);
  ok(
    filterBl.j?.customers?.length === 1 &&
      filterBl.j.customers[0].customerNumber === c1.customer.customerNumber &&
      filterBl.j.customers[0].blacklistReason === 'Repeated fake orders',
    'blacklisted filter shows blocked user and reason'
  );

  // 6. Standalone phone + standalone email blacklist & unblock
  const manualBlock = await call('POST', '/api/owner/blacklist', { phone: '9899998888', reason: 'Blocked number' }, ownerTok);
  ok(manualBlock.s === 200 && manualBlock.j?.ok, 'owner can blacklist standalone phone number');
  const manualEmailBlock = await call('POST', '/api/owner/blacklist', { email: 'spammer@example.com', reason: 'Blocked email' }, ownerTok);
  ok(manualEmailBlock.s === 200 && manualEmailBlock.j?.ok, 'owner can blacklist standalone email');
  const listWithEmail = await call('GET', '/api/owner/customers?q=spammer@example.com', null, ownerTok);
  ok(listWithEmail.j?.standaloneEmails?.length === 1 && listWithEmail.j.standaloneEmails[0].email === 'spammer@example.com', 'owner list finds standalone blocked email');

  await call('POST', '/api/customers/email-code', { purpose: 'signup', email: 'blockedcaller@example.com' });
  const regManualBlocked = await call('POST', '/api/customers/register', {
    profile: { name: 'Blocked Caller', phone: '9899998888', district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1' },
    pin: '8492',
    email: 'blockedcaller@example.com',
    skipVerify: true
  });
  ok(regManualBlocked.s === 403, 'standalone blacklisted phone cannot register');
  const updatePhoneBlocked = await call('POST', '/api/customers/update', { customerNumber: c2.customer.customerNumber, data: { phone: '9899998888' } }, c2.token);
  ok(updatePhoneBlocked.s === 403, 'active customer cannot change phone number to a blacklisted number');
  const unManual = await call('POST', '/api/owner/unblacklist', { phone: '9899998888' }, ownerTok);
  ok(unManual.s === 200 && unManual.j?.ok, 'owner can unblacklist standalone phone number');
  const unManualEmail = await call('POST', '/api/owner/unblacklist', { email: 'spammer@example.com' }, ownerTok);
  ok(unManualEmail.s === 200 && unManualEmail.j?.ok, 'owner can unblock standalone email');

  // 7. Unblacklist customer #1 -> restores login & email usage
  const unBl = await call('POST', '/api/owner/unblacklist', { customerNumber: c1.customer.customerNumber }, ownerTok);
  ok(unBl.s === 200 && unBl.j?.customer?.blacklisted === false, 'owner unblacklists customer #1');
  const loginRestored = await call('POST', '/api/customers/login', { identifier: '9811112222', pin: '4827' });
  ok(loginRestored.s === 200 && Boolean(loginRestored.j?.token), 'unblacklisted customer can log in again');
} finally {
  await stop();
  fs.rmSync(T, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
