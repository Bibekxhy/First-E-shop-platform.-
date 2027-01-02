import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reconstructStateFromRows } from '../src/db/supabaseRepo.ts';
import { applyLiveSupabaseHydration } from '../src/db/liveHydrationPolicy.ts';
import { createDurable } from '../src/ops/durable/index.ts';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import {
  isPreviewPlatformHost,
  isTrustedPublicHost,
  resolvePublicOrigin,
  resolveTrustedRequestHost
} from '../src/server/productMeta.ts';
import { sanitizeSeoSettings } from '../src/server/seoEngine.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err: any) {
    console.error(`  FAIL  ${name}\n        ${err?.stack || err}`);
    process.exitCode = 1;
  }
}

const makeReq = (headers: Record<string, string>, trustProxy = 1) => ({
  protocol: 'https',
  secure: true,
  app: { get: (k: string) => (k === 'trust proxy' ? trustProxy : undefined) },
  get: (name: string) => headers[name.toLowerCase()]
});

async function main() {
  console.log('Running Live-Shop-First Republish Protection verification...');

  // 1. Live Supabase conflicts win even when bundled AI Studio snapshot has HIGHER gv/sv counters
  await test('Conflict precedence: populated live Supabase beats AI Studio snapshot even when local gv/sv are higher', () => {
    const shared: any = {
      groups: [
        { id: 'grp-ai-studio', name: 'Old AI Studio Jacket', defaultPrice: 999, items: [{ id: 'p-old', name: 'Stale Jacket', price: 999 }] }
      ],
      settings: {
        shopName: 'Stale AI Studio Shop',
        deliveryFee: 500,
        seo: { canonicalBaseUrl: 'https://stale-ai.example.org' }
      },
      orders: [{ id: 'ord-stale' }],
      customers: [{ customerNumber: 'NP-000001', name: 'Stale Customer' }],
      messages: [{ id: 'm-stale' }],
      directChats: [{ customerNumber: 'NP-000001' }],
      salesLedger: [{ id: 'sl-stale' }],
      feedback: [{ id: 'fb-stale' }],
      reports: [{ id: 'rep-stale' }],
      blacklistedPhones: [{ phone: '9800000000' }],
      blacklistedEmails: [{ email: 'stale@test.com' }],
      promos: [{ id: 'pr-stale', code: 'OLD50' }],
      gv: 999,
      sv: 999,
      ov: 999,
      mv: 999,
      cv: 999,
      pv: 999
    };

    const hyd = reconstructStateFromRows({
      store_settings: [
        {
          id: 1,
          shop_name: 'Live Online Kathmandu Shop',
          delivery_fee: 120,
          gv: 14,
          sv: 8,
          ov: 22,
          mv: 5,
          cv: 11,
          pv: 3,
          extra: {
            seo: {
              canonicalBaseUrl: 'https://kathmandufashion.com.np',
              customDomains: ['www.kathmandufashion.com.np']
            }
          }
        }
      ],
      product_groups: [
        { id: 'grp-live', name: 'Live Winter Puffer', category: 'jacket', gender: 'unisex', default_price: 2450, sort_order: 0 }
      ],
      products: [
        { id: 'p-live-1', group_id: 'grp-live', name: 'Live Puffer Jacket', price: 2450, category: 'jacket', gender: 'unisex', sort_order: 0 }
      ],
      promo_codes: [
        { id: 'pr-live', code: 'LIVE20', type: 'percent', value: 20, active: true, one_per_customer: true }
      ]
    });

    assert.equal(hyd.hasLiveStore, true);
    const res = applyLiveSupabaseHydration(shared, hyd, { localGvBefore: 999, localSvBefore: 999 });

    assert.equal(res.appliedLiveStore, true);
    assert.equal(res.shouldPushInFlightGroups, false, 'Must NEVER push bundled AI Studio catalog back to live Supabase');
    assert.equal(res.shouldPushInFlightSettings, false, 'Must NEVER push bundled AI Studio settings back to live Supabase');
    assert.equal(shared.groups.length, 1);
    assert.equal(shared.groups[0].id, 'grp-live');
    assert.equal(shared.groups[0].items[0].price, 2450);
    assert.equal(shared.settings.shopName, 'Live Online Kathmandu Shop');
    assert.equal(shared.settings.deliveryFee, 120);
    assert.equal(shared.settings.seo.canonicalBaseUrl, 'https://kathmandufashion.com.np');
    assert.deepEqual(shared.settings.seo.customDomains, ['www.kathmandufashion.com.np']);
    assert.equal(shared.promos.length, 1);
    assert.equal(shared.promos[0].code, 'LIVE20');
    assert.equal(shared.gv, 14);
    assert.equal(shared.sv, 8);
    assert.equal(shared.ov, 22);
  });

  // 2. Deleted / empty live sections stay empty after republishing
  await test('Deletion fidelity: empty live sections stay empty instead of restoring stale AI Studio items', () => {
    const shared: any = {
      groups: [{ id: 'g-bundled', name: 'Deleted Product Group', items: [{ id: 'p-1', name: 'Old Tee', price: 700 }] }],
      settings: { shopName: 'Old Shop' },
      orders: [{ id: 'o-bundled' }],
      customers: [{ customerNumber: 'NP-100', name: 'Old User' }],
      messages: [{ id: 'm-bundled' }],
      directChats: [{ customerNumber: 'NP-100' }],
      salesLedger: [{ id: 'sl-bundled' }],
      feedback: [{ id: 'fb-bundled' }],
      reports: [{ id: 'rep-bundled' }],
      blacklistedPhones: [{ phone: '9811111111' }],
      blacklistedEmails: [{ email: 'old@example.org' }],
      promos: [{ id: 'pr-bundled', code: 'DELETED10' }],
      gv: 50,
      sv: 20,
      ov: 10,
      mv: 5,
      cv: 4,
      pv: 3
    };

    // Live DB exists (store_settings row present), but owner deleted all products, promos, reports, etc.
    const hyd = reconstructStateFromRows({
      store_settings: [{ id: 1, shop_name: 'Clean Live Shop', gv: 55, sv: 21, ov: 12, mv: 6, cv: 4, pv: 4 }],
      product_groups: [],
      products: [],
      promo_codes: [],
      orders: [],
      customers: [],
      customer_messages: [],
      direct_chat_threads: [],
      sales_ledger: [],
      product_feedback: [],
      customer_reports: [],
      blacklisted_identities: []
    });

    assert.equal(hyd.hasLiveStore, true);
    applyLiveSupabaseHydration(shared, hyd, { localGvBefore: 50, localSvBefore: 20 });

    assert.deepEqual(shared.groups, []);
    assert.deepEqual(shared.promos, []);
    assert.deepEqual(shared.orders, []);
    assert.deepEqual(shared.customers, []);
    assert.deepEqual(shared.messages, []);
    assert.deepEqual(shared.directChats, []);
    assert.deepEqual(shared.salesLedger, []);
    assert.deepEqual(shared.feedback, []);
    assert.deepEqual(shared.reports, []);
    assert.deepEqual(shared.blacklistedPhones, []);
    assert.deepEqual(shared.blacklistedEmails, []);
    assert.equal(shared.settings.shopName, 'Clean Live Shop');
  });

  // 3. In-flight live owner HTTP edit during boot hydration is preserved
  await test('In-flight live owner edit during boot hydration is preserved and queued to save', () => {
    const shared: any = {
      groups: [{ id: 'g-live-edit', name: 'Edited Live During Boot', items: [] }],
      settings: { shopName: 'Live Edited Name' },
      orders: [],
      customers: [],
      messages: [],
      directChats: [],
      salesLedger: [],
      feedback: [],
      reports: [],
      blacklistedPhones: [],
      blacklistedEmails: [],
      promos: [],
      gv: 16, // bumped from 15 while hydration was in flight
      sv: 9,  // bumped from 8 while hydration was in flight
      ov: 0,
      mv: 0,
      cv: 0,
      pv: 0
    };
    const hyd = reconstructStateFromRows({
      store_settings: [{ id: 1, shop_name: 'Before Boot Edit', gv: 15, sv: 8 }]
    });
    const res = applyLiveSupabaseHydration(shared, hyd, { localGvBefore: 15, localSvBefore: 8 });
    assert.equal(res.shouldPushInFlightGroups, true);
    assert.equal(res.shouldPushInFlightSettings, true);
    assert.equal(shared.groups[0].id, 'g-live-edit');
    assert.equal(shared.settings.shopName, 'Live Edited Name');
  });

  // 4. Fresh empty Supabase schema does not wipe local state
  await test('Fresh empty Supabase database reports hasLiveStore=false and leaves initial local seed untouched', () => {
    const hyd = reconstructStateFromRows({});
    assert.equal(hyd.hasLiveStore, false);
    const shared: any = { groups: [{ id: 'seed-1' }], settings: { shopName: 'Seed Shop' }, gv: 1, sv: 1 };
    const res = applyLiveSupabaseHydration(shared, hyd, { localGvBefore: 1, localSvBefore: 1 });
    assert.equal(res.appliedLiveStore, false);
    assert.equal(shared.groups[0].id, 'seed-1');
  });

  // 5. Cloud mirror blocks pre-hydration writes and respects cloud deletions & settings on reconcile
  await test('Cloud mirror blocks pre-hydration pushes and lets cloud settings/deletions win on reconcile', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'durable-live-first-'));
    try {
      const mem = new MemoryDurableStore();
      const nowIso = new Date().toISOString();
      // Pre-populate cloud mirror with live shop state (custom domain + empty deleted catalog + newer sv/gv)
      await mem.putDocs([
        {
          collection: 'meta',
          id: 'settings',
          json: JSON.stringify({
            shopName: 'Live Cloud Shop',
            seo: { canonicalBaseUrl: 'https://livebrand.com.np' }
          }),
          hash: 'h-settings',
          updatedAt: nowIso
        },
        {
          collection: 'meta',
          id: 'versions',
          json: JSON.stringify({ gv: 20, sv: 15, ov: 5 }),
          hash: 'h-versions',
          updatedAt: nowIso
        },
        {
          collection: 'meta',
          id: 'catalog',
          json: JSON.stringify({ empty: true, groupIds: [] }),
          hash: 'h-catalog',
          updatedAt: nowIso
        }
      ]);

      let primaryHydrated = false;
      const shared: any = {
        groups: [{ id: 'stale-ai-group', name: 'Stale AI Product', items: [{ id: 'p1', name: 'Stale', price: 100 }] }],
        settings: { shopName: 'Stale Bundled Shop', seo: { canonicalBaseUrl: '' } },
        orders: [],
        customers: [],
        feedback: [],
        gv: 2,
        sv: 2,
        ov: 1
      };

      const durable = await createDurable({
        dataDir: tmpDir,
        imgDir: path.join(tmpDir, 'img'),
        getShared: () => shared,
        flushData: () => true,
        requireOwner: (_req, _res, next) => next(),
        readCredentials: () => null,
        credentialsAreDefault: () => true,
        isPrimaryHydrated: () => primaryHydrated,
        store: mem
      });

      // While primary hydration is still in flight, neither sync nor pushNow nor reconcile may overwrite cloud!
      const preSync = await durable.runSync(true);
      assert.equal(preSync.ok, false);
      const prePush = await durable.pushNow('boot-test');
      assert.equal(prePush.ok, false);
      const preRec = await durable.reconcilePausedSync('boot-test');
      assert.equal(preRec.ok, false);

      // Cloud settings & empty catalog must still be untouched
      const cloudSettingsBefore = JSON.parse((await mem.getDoc('meta', 'settings'))!.json);
      assert.equal(cloudSettingsBefore.shopName, 'Live Cloud Shop');
      assert.equal(JSON.parse((await mem.getDoc('meta', 'catalog'))!.json).empty, true);

      // Now hydration finishes and reconcile runs -> live cloud settings & empty catalog win over stale local snapshot!
      primaryHydrated = true;
      const rec = await durable.reconcilePausedSync('post-hydration-test');
      assert.equal(rec.ok, true);
      assert.equal(shared.settings.shopName, 'Live Cloud Shop');
      assert.equal(shared.settings.seo.canonicalBaseUrl, 'https://livebrand.com.np');
      assert.deepEqual(shared.groups, []);
      durable.stop();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 6. Custom domain sanitization & precedence (Owner Hub + Hosting Env + Preview Protection + SEC-02)
  await test('SEO sanitizer validates custom domains and rejects unsafe schemes, credentials, placeholders, and private IPs', () => {
    const clean = sanitizeSeoSettings({
      canonicalBaseUrl: '  www.KathmanduShop.com.np/some/path?x=1  ',
      customDomains: [
        'https://kathmandushop.com.np/',
        'shop.kathmandushop.com.np',
        'javascript:alert(1)',
        'http://127.0.0.1:3000',
        'http://169.254.169.254/latest/meta-data',
        'https://user:pass@evil.org',
        'example.com',
        'shop.kathmandushop.com.np' // duplicate
      ]
    });
    assert.equal(clean.canonicalBaseUrl, 'https://www.kathmandushop.com.np');
    assert.deepEqual(clean.customDomains, ['kathmandushop.com.np', 'shop.kathmandushop.com.np']);

    const bad = sanitizeSeoSettings({ canonicalBaseUrl: 'http://192.168.1.5' });
    assert.equal(bad.canonicalBaseUrl, '');
  });

  await test('Custom domain precedence: Owner Hub SEO and hosting PUBLIC_SITE_URL/CUSTOM_DOMAINS beat AI Studio preview APP_URL while blocking spoofed headers', () => {
    const previewAppUrl = 'https://ais-pre-abc12345.asia-southeast1.run.app';
    assert.equal(isPreviewPlatformHost('ais-pre-abc12345.asia-southeast1.run.app'), true);
    assert.equal(isPreviewPlatformHost('ais-dev-xyz999.us-central1.run.app'), true);
    assert.equal(isPreviewPlatformHost('www.kathmandushop.com.np'), false);

    const localReq = makeReq({ host: '127.0.0.1:3000' });

    // Priority 1: Live Owner Hub canonicalBaseUrl beats PUBLIC_SITE_URL and preview APP_URL
    assert.equal(
      resolvePublicOrigin(
        localReq as any,
        previewAppUrl,
        { seo: { canonicalBaseUrl: 'https://www.kathmandushop.com.np' } },
        { PUBLIC_SITE_URL: 'https://hosting-override.com.np' }
      ),
      'https://www.kathmandushop.com.np'
    );

    // Priority 2: Hosting PUBLIC_SITE_URL beats preview APP_URL when Owner Hub canonicalBaseUrl is unset
    assert.equal(
      resolvePublicOrigin(
        localReq as any,
        previewAppUrl,
        { seo: {} },
        { PUBLIC_SITE_URL: 'https://hosting-live.com.np' }
      ),
      'https://hosting-live.com.np'
    );

    // Priority 3: Trusted incoming custom domain header matching settings.seo.customDomains beats preview APP_URL
    const customReq = makeReq({
      host: '127.0.0.1:3000',
      'x-forwarded-host': 'shop.mybrand.com.np',
      'x-forwarded-proto': 'https'
    });
    assert.equal(
      resolvePublicOrigin(
        customReq as any,
        previewAppUrl,
        { seo: { customDomains: ['mybrand.com.np', 'shop.mybrand.com.np'] } },
        {}
      ),
      'https://shop.mybrand.com.np'
    );
    assert.equal(
      resolveTrustedRequestHost(
        customReq as any,
        previewAppUrl,
        { seo: { customDomains: ['mybrand.com.np', 'shop.mybrand.com.np'] } },
        {}
      ),
      'shop.mybrand.com.np'
    );

    // Priority 4: Hosting CUSTOM_DOMAINS beats preview APP_URL even on internal host
    assert.equal(
      resolvePublicOrigin(
        localReq as any,
        previewAppUrl,
        { seo: {} },
        { CUSTOM_DOMAINS: 'livebrand.com.np, www.livebrand.com.np' }
      ),
      'https://livebrand.com.np'
    );

    // SEC-02: Spoofed X-Forwarded-Host is ALWAYS rejected even when custom domains exist
    const spoofedReq = makeReq({
      host: '127.0.0.1:3000',
      'x-forwarded-host': 'evil-phishing.attacker.org',
      'x-forwarded-proto': 'https'
    });
    assert.equal(isTrustedPublicHost('evil-phishing.attacker.org', ['livebrand.com.np']), false);
    const safeOrigin = resolvePublicOrigin(
      spoofedReq as any,
      previewAppUrl,
      { seo: { customDomains: ['livebrand.com.np'] } },
      {}
    );
    assert.equal(safeOrigin, 'https://livebrand.com.np');
    assert.ok(!safeOrigin.includes('evil-phishing.attacker.org'));
  });

  // 7. Boot backfill safeguard verification
  await test('Boot bootstrap (supabaseBackfill.ts) never executes stage2-reconcile overwrites on populated live databases', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/db/supabaseBackfill.ts'), 'utf8');
    assert.ok(!src.includes("source: 'stage2-reconcile'"), 'stage2-reconcile boot overwrite must be removed');
    assert.ok(src.includes('anyProbeFailed'), 'boot bootstrap must fail closed when table probes error');
  });

  console.log(`\nLive-Shop-First Republish Protection checks passed: ${passed}/8`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
