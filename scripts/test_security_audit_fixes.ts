import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { publicGroupsForRole, publicCustomer } from '../src/server/storeHelpers.ts';
import {
  resolvePublicOrigin,
  resolveTrustedRequestHost,
  resolveSharedProductFromGroups
} from '../src/server/productMeta.ts';
import { buildSitemapXml, buildGoogleShoppingFeedXml, buildLlmsTxt } from '../src/server/seoEngine.ts';
import { entries as chatbotEntries } from '../src/chatbot/server/tools.ts';
import { securityHeadersFor } from '../src/server/securityHeaders.ts';
import { writeRateLimiter } from '../src/server/compress.ts';
import { createSessionPersistence } from '../src/server/sessionPersistence.ts';
import { getPinValidationError, isValidPinShape } from '../src/components/CustomerSecurity.tsx';
import { INITIAL_SAMPLE_ORDERS } from '../src/data/initialOrders.ts';

const root = path.resolve(process.cwd());
let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok   ${label}`);
};

// 1. SEC-01: Role-aware catalog field & hidden-item isolation
check('SEC-01: publicGroupsForRole strips owner secrets and hides hidden groups/items for guests & customers', () => {
  const rawGroups = [
    {
      id: 'g-visible',
      name: 'Men Jackets',
      category: 'men',
      costPrice: 1200,
      supplierNotes: 'Asan supplier #4',
      items: [
        {
          id: 'p-1',
          name: 'Denim Jacket',
          price: 3200,
          code: 'MJ-101',
          productCode: 'MJ-101',
          internalCode: 'INT-99',
          costPrice: 1450,
          supplierNotes: 'Margin 55%',
          comboParts: [
            { id: 'cp-1', name: 'Jacket', price: 2200, code: 'CP-1', costPrice: 900, supplierNotes: 'secret' }
          ]
        },
        {
          id: 'p-hidden',
          name: 'Unpublished Prototype',
          price: 9999,
          hidden: true,
          code: 'SEC-001',
          costPrice: 500
        }
      ]
    },
    {
      id: 'g-hidden',
      name: 'Draft Winter Drop',
      category: 'men',
      hidden: true,
      items: [{ id: 'p-draft', name: 'Draft Coat', price: 4500, code: 'DR-1' }]
    }
  ];

  const guestView = publicGroupsForRole(rawGroups, 'guest');
  assert.equal(guestView.length, 1);
  assert.equal(guestView[0].items.length, 1);
  assert.equal(guestView[0].items[0].code, undefined, 'guest must not receive product code');
  assert.equal(guestView[0].items[0].costPrice, undefined);
  assert.equal(guestView[0].items[0].supplierNotes, undefined);
  assert.equal(guestView[0].items[0].internalCode, undefined);
  assert.equal(guestView[0].items[0].comboParts[0].costPrice, undefined);
  assert.equal(guestView[0].items[0].comboParts[0].code, undefined);

  const custView = publicGroupsForRole(rawGroups, 'customer');
  assert.equal(custView.length, 1, 'customer must not receive hidden groups');
  assert.equal(custView[0].items.length, 1, 'customer must not receive hidden items');
  assert.equal(custView[0].items[0].code, 'MJ-101', 'customer retains code for exact code search & WhatsApp');
  assert.equal(custView[0].items[0].costPrice, undefined, 'customer must not receive costPrice');
  assert.equal(custView[0].items[0].supplierNotes, undefined, 'customer must not receive supplierNotes');
  assert.equal(custView[0].items[0].internalCode, undefined, 'customer must not receive internalCode');
  assert.equal(custView[0].items[0].comboParts[0].costPrice, undefined);
  assert.equal(custView[0].items[0].comboParts[0].supplierNotes, undefined);

  const serviceView = publicGroupsForRole(rawGroups, 'service');
  assert.equal(serviceView.length, 2, 'manager sees hidden groups for operations');
  assert.equal(serviceView[0].items[0].costPrice, undefined, 'manager must not receive owner costPrice');
  assert.equal(serviceView[0].items[0].supplierNotes, undefined, 'manager must not receive owner supplierNotes');

  const ownerView = publicGroupsForRole(rawGroups, 'owner');
  assert.equal(ownerView[0].items[0].costPrice, 1450, 'owner retains full catalog metadata');

  // Public share lookup, SEO feeds & chatbot must also exclude hidden items
  assert.equal(resolveSharedProductFromGroups(rawGroups as any, 'p-hidden'), null);
  assert.equal(resolveSharedProductFromGroups(rawGroups as any, 'p-draft'), null);
  assert.ok(resolveSharedProductFromGroups(rawGroups as any, 'p-1'));

  const sitemap = buildSitemapXml({
    origin: 'https://shop.test',
    groups: rawGroups,
    settings: { shopName: 'Shop' },
    imgDir: path.join(root, 'data/img'),
    publicDir: path.join(root, 'public')
  });
  assert.ok(!sitemap.includes('unpublished-prototype') && !sitemap.includes('draft-coat'));

  const llms = buildLlmsTxt({
    origin: 'https://shop.test',
    groups: rawGroups,
    settings: { shopName: 'Shop' },
    feedback: []
  });
  assert.ok(!llms.includes('Unpublished Prototype') && !llms.includes('Draft Coat'));

  const feed = buildGoogleShoppingFeedXml({
    origin: 'https://shop.test',
    groups: rawGroups,
    settings: { shopName: 'Shop' },
    imgDir: path.join(root, 'data/img'),
    publicDir: path.join(root, 'public')
  });
  assert.ok(!feed.includes('p-hidden') && !feed.includes('p-draft'));

  const botItems = chatbotEntries({ groups: rawGroups as any, settings: {} as any });
  assert.deepEqual(botItems.map((e) => e.item.id), ['p-1']);
});

// 2. SEC-02: X-Forwarded-Host poisoning prevention
check('SEC-02: resolvePublicOrigin and resolveTrustedRequestHost reject attacker X-Forwarded-Host headers', () => {
  const makeReq = (headers: Record<string, string>, trustProxy = 1) => ({
    protocol: 'https',
    secure: true,
    app: { get: (k: string) => (k === 'trust proxy' ? trustProxy : undefined) },
    get: (name: string) => headers[name.toLowerCase()]
  });

  const poisoned = makeReq({
    host: '127.0.0.1:3000',
    'x-forwarded-host': 'evil-phishing.attacker.org',
    'x-forwarded-proto': 'https'
  });
  const origin = resolvePublicOrigin(poisoned as any, '');
  assert.ok(!origin.includes('evil-phishing.attacker.org'), `Poisoned X-Forwarded-Host leaked into origin: ${origin}`);
  assert.equal(resolveTrustedRequestHost(poisoned as any, ''), '127.0.0.1:3000');

  const cloudPreview = makeReq({
    host: '127.0.0.1:3000',
    'x-forwarded-host': 'nepaleshop.ai.studio',
    'x-forwarded-proto': 'https'
  });
  assert.equal(resolvePublicOrigin(cloudPreview as any, ''), 'https://nepaleshop.ai.studio');
  assert.equal(resolvePublicOrigin(poisoned as any, 'https://mycustomshop.com.np'), 'https://mycustomshop.com.np');
});

// 3. SEC-07: PIN-less setup redaction
check('SEC-07: publicCustomer redacts sensitive profile fields while loginPinHash is unset', () => {
  const unconfigured = {
    customerNumber: 'NP-900001',
    username: 'suman_k',
    name: 'Suman',
    phone: '9841000000',
    district: 'Kathmandu',
    municipality: 'KMC',
    wardNo: '4',
    place: 'Baluwatar Gate 3',
    pin: { lat: 27.72, lng: 85.33 },
    email: 'private@gmail.com',
    emailVerified: false,
    loginPinHash: '',
    createdAt: '2026-01-01T00:00:00Z'
  };
  const redacted = publicCustomer(unconfigured, { redactUntilPinSet: true });
  assert.equal(redacted.hasLoginPin, false);
  assert.equal(redacted.place, '');
  assert.equal(redacted.pin, null);
  assert.equal(redacted.email, '');
  assert.equal(redacted.district, '');

  const configured = publicCustomer({ ...unconfigured, loginPinHash: '$2b$10$hash' }, { redactUntilPinSet: true });
  assert.equal(configured.hasLoginPin, true);
  assert.equal(configured.place, 'Baluwatar Gate 3');
  assert.equal(configured.email, 'private@gmail.com');
});

// 4. SEC-08: SameSite=Lax on custom standalone HTTPS domains, SameSite=None on embedded previews
check('SEC-08: session cookies use SameSite=Lax on custom APP_URL domains and SameSite=None when embedded', () => {
  const prevAppUrl = process.env.APP_URL;
  const tmpDir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'np-sec08-'));
  try {
    const sp = createSessionPersistence({
      dataDir: tmpDir,
      sessionsFile: path.join(tmpDir, 'sessions.json'),
      isCustomerBlacklisted: () => false,
      getBlacklistInfo: () => ({ blocked: false, reason: '' }),
      lookupCustomerByNumber: () => null
    } as any);

    let cookieOpts: any = null;
    const mockRes: any = {
      req: { secure: true, headers: { 'x-forwarded-proto': 'https' } },
      cookie: (_n: string, _v: string, opts: any) => {
        cookieOpts = opts;
      }
    };

    delete process.env.APP_URL;
    sp.setSessionCookie(mockRes, 'tok-preview');
    assert.equal(cookieOpts.sameSite, 'none');

    process.env.APP_URL = 'https://trendwarenepal.com.np';
    sp.setSessionCookie(mockRes, 'tok-prod');
    assert.equal(cookieOpts.sameSite, 'lax');
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 5. SEC-13: Security headers & Rate-limit headers
check('SEC-13: securityHeadersFor emits COOP and X-Frame-Options on standalone domains; writeRateLimiter emits X-RateLimit-*', () => {
  const standaloneHeaders = securityHeadersFor({
    secure: true,
    mode: 'enforce',
    production: true,
    frameAncestors: `'self'`
  });
  assert.equal(standaloneHeaders['Cross-Origin-Opener-Policy'], 'same-origin-allow-popups');
  assert.equal(standaloneHeaders['X-Frame-Options'], 'SAMEORIGIN');

  const limiter = writeRateLimiter(10);
  const headersMap: Record<string, string> = {};
  let nextCalled = false;
  limiter(
    { method: 'POST', path: '/orders', ip: '127.0.0.9' },
    {
      setHeader: (k: string, v: string) => {
        headersMap[k] = v;
      }
    },
    () => {
      nextCalled = true;
    }
  );
  assert.equal(nextCalled, true);
  assert.ok(Number(headersMap['X-RateLimit-Limit']) >= 10);
  assert.ok(Number(headersMap['X-RateLimit-Remaining']) >= 0);
  assert.ok(Number(headersMap['X-RateLimit-Reset']) > 0);
});

// 6. BUG-01, BUG-03, BUG-06, SEC-14: Static & pure helper invariants
check('BUG-01/03/06 & SEC-14: no client Firestore SDK, no Feathers typo, strict client checkPin parity, dummy sample phones', () => {
  const fbSrc = fs.readFileSync(path.join(root, 'src/firebase.ts'), 'utf8');
  assert.ok(!fbSrc.includes('firebase/firestore'), 'src/firebase.ts must not bundle firebase/firestore');
  assert.ok(!fbSrc.includes('testConnection('), 'src/firebase.ts must not run doomed Firestore testConnection()');

  const bannerSrc = fs.readFileSync(path.join(root, 'src/components/HomepageHangingBanner.tsx'), 'utf8');
  assert.ok(!bannerSrc.includes('hanging-1.png'), 'HomepageHangingBanner must not render typo PNGs');
  assert.ok(bannerSrc.includes('for more Features'), 'HomepageHangingBanner must spell Features accurately');

  assert.equal(isValidPinShape('1234'), false);
  assert.equal(isValidPinShape('1111'), false);
  assert.equal(isValidPinShape('abcd'), false);
  assert.equal(isValidPinShape('password'), false);
  assert.equal(isValidPinShape('Nepal@2026'), true);
  assert.ok(getPinValidationError('1234')?.includes('1234'));

  for (const ord of INITIAL_SAMPLE_ORDERS) {
    assert.match(ord.phone, /^980000000[1-7]$/, `Sample order ${ord.id} must use reserved dummy phone`);
  }
});

console.log(`\n✔ Security Audit & Bug Regression Suite passed (${passed}/${passed} checks).`);
