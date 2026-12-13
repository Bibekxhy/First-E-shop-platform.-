// Unit tests for Stage 3 Supabase repository reconstruction, path safety helpers, and offline no-op guarantees.
// Usage: npx tsx scripts/test_supabase_repo.ts

import assert from 'node:assert/strict';
import path from 'node:path';
import {
  clearSupabaseAuthInvalid,
  clearSupabaseSchemaPending,
  getSupabaseConfigStatus,
  isSupabaseAccessTokenInvalid,
  isSupabaseAuthInvalid,
  isSupabaseConfigured,
  isSupabaseSchemaPending,
  markSupabaseAccessTokenInvalid,
  markSupabaseAuthInvalid,
  sanitizeErr
} from '../src/db/supabaseAdmin.ts';
import {
  enqueueSupabaseWrite,
  getSupabaseWriteQueueStats,
  resetSupabaseWriteQueueForTests,
  supabaseWriteQueueHealthCheck
} from '../src/db/supabaseWriteQueue.ts';
import {
  reconstructStateFromRows,
  syncCatalogToSupabase,
  saveSettingsAndVersionsToSupabase,
  upsertCustomerInSupabase,
  upsertPromoInSupabase,
  deletePromoInSupabase,
  upsertFeedbackInSupabase,
  deleteFeedbackInSupabase,
  syncReportsInSupabase,
  syncMessagesToSupabase,
  syncDirectChatsToSupabase,
  saveOrderProofToSupabase,
  saveVolatileNamespaceInSupabase,
  deleteAuthSessionsInSupabase,
  syncAllAuthSessionsToSupabase,
  upsertRevokedSessionInSupabase,
  saveBlacklistStateInSupabase,
  restoreBackupPeopleToSupabase,
  recordOpsStorageMetricInSupabase,
  rpcPlaceOrder,
  rpcEditOrCancelOrder,
  rpcStaffUpdateOrders,
  rpcMarkOutOfStock,
  rpcRestockOrders,
  rpcSettlePayment
} from '../src/db/supabaseRepo.ts';
import {
  isValidProductImageName,
  isValidOgImageName,
  isValidCustomerNumber,
  resolveWithinDir,
  uploadProductImageNow,
  deleteProductImages,
  uploadProfilePhotoToStorage,
  downloadProfilePhotoFromStorage,
  deleteProfilePhotoFromStorage
} from '../src/db/supabaseStorage.ts';
import { createSupabaseDurableStore } from '../src/ops/durable/supabaseStore.ts';
import { goLiveChecks } from '../src/ops/goLiveCheck.ts';

async function main() {
  console.log('=== Stage 3 Supabase Repo & Storage Tests ===');

  // 1. Storage validation & path traversal confinement
  assert.equal(isValidProductImageName('a'.repeat(40) + '.jpg'), true);
  assert.equal(isValidProductImageName('0123456789abcdef0123456789abcdef01234567.webp'), true);
  assert.equal(isValidProductImageName('../escape.jpg'), false);
  assert.equal(isValidProductImageName('short.jpg'), false);
  assert.equal(isValidProductImageName('g'.repeat(40) + '.jpg'), false);

  assert.equal(isValidOgImageName('abc123-800.jpg'), true);
  assert.equal(isValidOgImageName('../abc123-800.jpg'), false);

  assert.equal(isValidCustomerNumber('NP-123456'), true);
  assert.equal(isValidCustomerNumber('user_01'), true);
  assert.equal(isValidCustomerNumber('../etc/passwd'), false);

  const baseDir = path.resolve('/tmp/tw_test_img_dir');
  assert.equal(resolveWithinDir(baseDir, 'photo.jpg'), path.join(baseDir, 'photo.jpg'));
  assert.equal(resolveWithinDir(baseDir, '../outside.jpg'), null);
  assert.equal(resolveWithinDir(baseDir, '/abs/path.jpg'), null);
  console.log('  [OK] Storage filename & path traversal checks');

  // 2. Error sanitizer strips secret tokens / keys / URLs
  const dirtyErr = new Error('fail https://xyz.supabase.co eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.aaa.bbb sbp_1234567890abcdef1234');
  const cleaned = sanitizeErr(dirtyErr);
  assert.equal(cleaned.includes('eyJ'), false);
  assert.equal(cleaned.includes('sbp_'), false);
  assert.equal(cleaned.includes('https://'), false);
  console.log('  [OK] sanitizeErr redacts sensitive values');

  // 3. Reconstruct state from synthetic PostgreSQL rows
  const nowIso = new Date().toISOString();
  const futureMs = Date.now() + 600_000;
  const hyd = reconstructStateFromRows({
    store_settings: [
      {
        id: 1,
        gv: 7,
        sv: 3,
        ov: 12,
        mv: 4,
        cv: 5,
        pv: 2,
        shop_name: 'Trend Ware Nepal',
        settings: { shopName: 'Trend Ware Nepal', categories: [{ id: 'men', name: 'Men' }] }
      }
    ],
    product_groups: [
      { id: 'grp_1', name: 'Tees', category: 'men', subcategory: 't-shirts', gender: 'men', sort_order: 0 }
    ],
    products: [
      {
        id: 'prod_1',
        group_id: 'grp_1',
        code: 'TW001',
        slug: 'classic-tee',
        name: 'Classic Tee',
        price: 1200,
        image_url: '/api/img/' + 'a'.repeat(40) + '.jpg',
        images: ['/api/img/' + 'a'.repeat(40) + '.jpg'],
        available_sizes: ['M', 'L'],
        is_out_of_stock: false,
        sort_order: 0
      }
    ],
    customers: [
      {
        customer_number: 'NP-100001',
        username: 'aayush',
        name: 'Aayush',
        phone: '9800000001',
        email: 'aayush@example.com',
        email_verified: true,
        district: 'Kathmandu',
        municipality: 'KMC',
        ward_no: '10',
        blacklisted: false,
        profile_photo_version: 3,
        created_at: nowIso
      }
    ],
    orders: [
      {
        id: 'ord_1',
        order_number: 101,
        customer_number: 'NP-100001',
        customer_name: 'Aayush',
        phone: '9800000001',
        district: 'Kathmandu',
        municipality: 'KMC',
        ward_no: '10',
        total_price: 1200,
        delivery_charge: 100,
        status: 'out_for_delivery',
        tracking: { driverId: 'drv_1' },
        proof: { at: nowIso, by: 'Ram', image: 'data:image/png;base64,iVBORw==' },
        created_at: nowIso
      }
    ],
    order_items: [
      {
        id: 'oi_1',
        order_id: 'ord_1',
        line_index: 0,
        product_id: 'prod_1',
        name: 'Classic Tee',
        image_url: '/api/img/' + 'a'.repeat(40) + '.jpg',
        price: 1200,
        quantity: 1,
        selected_size: 'M'
      }
    ],
    promo_codes: [
      { id: 'prm_1', code: 'WELCOME10', type: 'percent', value: 10, active: true, one_per_customer: true }
    ],
    promo_redemptions: [
      { id: 'red_1', promo_id: 'prm_1', customer_number: 'NP-100001', order_id: 'ord_1', phone_norm: '9800000001', redeemed_at: nowIso }
    ],
    direct_chat_threads: [
      {
        id: 'dct_1',
        channel: 'manager',
        customer_number: 'NP-100001',
        customer_name: 'Aayush',
        last_message_at: nowIso,
        expires_at: new Date(futureMs).toISOString(),
        last_sender: 'customer',
        unread_for_customer: 0,
        unread_for_manager: 1
      }
    ],
    direct_chat_messages: [
      { id: 'dcm_1', thread_id: 'dct_1', sender_role: 'customer', sender_label: 'Aayush', text: 'Hello', created_at: nowIso }
    ],
    volatile_security_state: [
      { namespace: '__app_order_activity', payload: [{ at: nowIso, by: 'Ram', action: 'accept', orderId: 'ord_1', orderNumber: 101, customerName: 'Aayush', district: 'Kathmandu' }] },
      { namespace: '__app_order_notes', payload: { ord_1: [{ at: nowIso, by: 'Ram', text: 'Call on arrival' }] } },
      { namespace: '__cust_last_spots', payload: { ord_1: { lat: 27.7, lng: 85.3, accuracy: 12, at: Date.now() } } },
      { namespace: '__driver_secret', payload: { hex: 'deadbeef' } },
      { namespace: 'loginGuard', payload: { entries: [] } }
    ],
    auth_sessions: [
      { token: 'tok_live', role: 'customer', user_id: 'NP-100001', customer_number: 'NP-100001', created_at: Date.now(), expires_at: futureMs },
      { token: 'tok_exp', role: 'customer', user_id: 'NP-100001', customer_number: 'NP-100001', created_at: Date.now(), expires_at: Date.now() - 1000 }
    ]
  });

  assert.equal(hyd.shared.gv, 7);
  assert.equal(hyd.shared.groups.length, 1);
  assert.equal(hyd.shared.groups[0].items[0].id, 'prod_1');
  assert.equal(hyd.shared.orders[0].driverId, 'drv_1');
  assert.equal(hyd.shared.orders[0].items[0].productId, 'prod_1');
  assert.equal(hyd.shared.promos[0].redemptions.length, 1);
  assert.equal(hyd.shared.directChats[0].messages[0].text, 'Hello');
  assert.equal(hyd.orderProofs.ord_1?.by, 'Ram');
  assert.equal(hyd.specialState.appActivity?.length, 1);
  assert.equal(hyd.specialState.appNotes?.ord_1?.[0]?.text, 'Call on arrival');
  assert.equal(hyd.specialState.custLastSpots?.ord_1?.lat, 27.7);
  assert.equal(hyd.specialState.driverSecretHex, 'deadbeef');
  assert.equal(hyd.volatileParts.loginGuard !== undefined, true);
  assert.equal(hyd.sessions.length, 1);
  assert.equal(hyd.sessions[0].token, 'tok_live');
  assert.equal(hyd.customerProfilePhotos.length, 1);
  assert.equal(hyd.customerProfilePhotos[0].version, 3);
  console.log('  [OK] reconstructStateFromRows mapped all entities cleanly');

  // 4. Offline safe no-op checks (when Supabase env vars are absent)
  if (!isSupabaseConfigured()) {
    await syncCatalogToSupabase([], 1);
    await saveSettingsAndVersionsToSupabase({ settings: {} });
    await upsertCustomerInSupabase({ customerNumber: 'NP-1' });
    await upsertPromoInSupabase({ id: 'p1', code: 'C' }, 1);
    await deletePromoInSupabase('p1', 1);
    await upsertFeedbackInSupabase({ id: 'f1', productId: 'prod_1', customerNumber: 'NP-1' });
    await deleteFeedbackInSupabase('f1');
    await syncReportsInSupabase([]);
    await syncMessagesToSupabase([], 1);
    await syncDirectChatsToSupabase([], 1);
    await saveOrderProofToSupabase('ord_1', { at: nowIso, by: 'Ram', image: 'x' });
    await saveVolatileNamespaceInSupabase('__app_order_notes', {});
    await deleteAuthSessionsInSupabase(['tok']);
    await syncAllAuthSessionsToSupabase([]);
    await upsertRevokedSessionInSupabase('tok', 'replaced', Date.now());
    await saveBlacklistStateInSupabase({ customers: [], blacklistedPhones: [], blacklistedEmails: [] });
    await restoreBackupPeopleToSupabase({
      customers: [],
      orders: [],
      salesLedger: [],
      feedback: [],
      blacklistedPhones: [],
      blacklistedEmails: [],
      promos: [],
      shared: { settings: {} }
    });
    assert.deepEqual(await rpcPlaceOrder({}), { ok: true, skipped: true });
    assert.deepEqual(await rpcEditOrCancelOrder({}), { ok: true, skipped: true });
    assert.deepEqual(await rpcStaffUpdateOrders([]), { ok: true, skipped: true });
    assert.deepEqual(await rpcMarkOutOfStock('o1', ['p1'], 'owner'), { ok: true, skipped: true });
    assert.deepEqual(await rpcRestockOrders({ productId: 'p1', by: 'owner' }), { ok: true, skipped: true });
    assert.deepEqual(await rpcSettlePayment(['o1'], {}), { ok: true, skipped: true });
    assert.equal(await uploadProductImageNow('a'.repeat(40) + '.jpg', Buffer.from([1, 2]), 'image/jpeg'), true);
    assert.equal(await uploadProductImageNow('../bad.jpg', Buffer.from([1, 2]), 'image/jpeg'), false);
    assert.equal(await deleteProductImages(['a'.repeat(40) + '.jpg']), 0);
    assert.equal(await uploadProfilePhotoToStorage('NP-1', Buffer.from([1, 2]), 'image/jpeg'), true);
    assert.equal(await uploadProfilePhotoToStorage('../bad', Buffer.from([1, 2]), 'image/jpeg'), false);
    assert.equal(await downloadProfilePhotoFromStorage('NP-1'), null);
    assert.equal(await deleteProfilePhotoFromStorage('NP-1'), true);
    assert.equal(await deleteProfilePhotoFromStorage('../bad'), false);
    await recordOpsStorageMetricInSupabase({ id: 'test', recordedAt: nowIso, metrics: { bytes: 1 } });
    const supaDurable = await createSupabaseDurableStore();
    assert.equal(Boolean(supaDurable.store), false);
    assert.equal(typeof supaDurable.error, 'string');
    console.log('  [OK] Offline no-op safety verified across all Stage 3 & Stage 4 helpers');
  } else {
    console.log('  [OK] Live Supabase env detected; skipped offline-only no-op assertions');
  }

  // 5. Stage 4 goLiveChecks recognize Supabase guidance and durableConfigured flag
  const unconfiguredChecks = goLiveChecks({
    isProduction: true,
    env: { APP_URL: 'https://shop.example.com', SESSION_SECRET: 'a'.repeat(32), PAYMENTS_MODE: 'off' },
    durableConfigured: false,
    credentialSource: 'file',
    emailConfigured: true,
    sessionSecretEnvSet: true
  });
  assert.equal(unconfiguredChecks[0].level, 'fail');
  assert.match(unconfiguredChecks[0].detail, /SUPABASE_URL/);

  const missingEncKeyChecks = goLiveChecks({
    isProduction: true,
    env: { APP_URL: 'https://shop.example.com', SESSION_SECRET: 'a'.repeat(32), PAYMENTS_MODE: 'off' },
    durableConfigured: true,
    credentialSource: 'file',
    emailConfigured: true,
    sessionSecretEnvSet: true
  });
  assert.equal(missingEncKeyChecks[0].level, 'fail');
  assert.match(missingEncKeyChecks[0].detail, /CREDENTIAL_ENCRYPTION_KEY/);

  const configuredChecks = goLiveChecks({
    isProduction: true,
    env: {
      APP_URL: 'https://shop.example.com',
      SESSION_SECRET: 'a'.repeat(32),
      CREDENTIAL_ENCRYPTION_KEY: 'b'.repeat(64),
      PAYMENTS_MODE: 'off'
    },
    durableConfigured: true,
    credentialSource: 'file',
    emailConfigured: true,
    sessionSecretEnvSet: true
  });
  assert.equal(configuredChecks[0].level, 'ok');
  console.log('  [OK] Stage 4 goLiveChecks assertions passed');

  // 6. Auth circuit-breaker, placeholder filtering, and write-queue fail-fast on Invalid API key
  {
    const placeholderEnv: NodeJS.ProcessEnv = {
      SUPABASE_URL: 'MY_SUPABASE_URL',
      SUPABASE_SERVICE_ROLE_KEY: 'MY_SUPABASE_SERVICE_ROLE_KEY',
      SUPABASE_ACCESS_TOKEN: 'YOUR_ACCESS_TOKEN'
    };
    const phStatus = getSupabaseConfigStatus(placeholderEnv);
    assert.equal(phStatus.configured, false);
    assert.equal(phStatus.accessTokenPresent, false);

    const fakeEnv: NodeJS.ProcessEnv = {
      SUPABASE_URL: 'https://demo12345678.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'invalid_key_v1',
      SUPABASE_ACCESS_TOKEN: 'sbp_invalid_token_v1'
    };
    clearSupabaseAuthInvalid();
    assert.equal(isSupabaseConfigured(fakeEnv), true);
    assert.equal(isSupabaseAuthInvalid(fakeEnv), false);

    markSupabaseAuthInvalid('volatile_security_state upsert failed: Invalid API key', fakeEnv);
    markSupabaseAccessTokenInvalid('Management API HTTP 401: Invalid access token', fakeEnv);
    assert.equal(isSupabaseAuthInvalid(fakeEnv), true);
    assert.equal(isSupabaseAccessTokenInvalid(fakeEnv), true);
    assert.equal(isSupabaseConfigured(fakeEnv), false);

    // Updating credentials automatically resets eligibility for the new signature
    const rotatedEnv: NodeJS.ProcessEnv = {
      SUPABASE_URL: 'https://demo12345678.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'valid_key_v2',
      SUPABASE_ACCESS_TOKEN: 'sbp_valid_token_v2'
    };
    assert.equal(isSupabaseAuthInvalid(rotatedEnv), false);
    assert.equal(isSupabaseAccessTokenInvalid(rotatedEnv), false);
    assert.equal(isSupabaseConfigured(rotatedEnv), true);

    // Write queue must NOT retry 6 times when an auth error is thrown
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevPat = process.env.SUPABASE_ACCESS_TOKEN;
    try {
      clearSupabaseAuthInvalid();
      resetSupabaseWriteQueueForTests();
      process.env.SUPABASE_URL = 'https://demo12345678.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'bad_service_key_test';
      delete process.env.SUPABASE_ACCESS_TOKEN;

      let calls = 0;
      enqueueSupabaseWrite(
        'volatile_test_auth',
        async () => {
          calls += 1;
          throw new Error('volatile_security_state upsert failed: Invalid API key');
        },
        { label: 'saveVolatilePartsTest', maxAttempts: 6, backoffMs: [20, 20, 20] }
      );
      await new Promise((r) => setTimeout(r, 90));
      assert.equal(calls, 1, 'Queue should stop after first auth rejection without looping retries');
      assert.equal(isSupabaseAuthInvalid(), true);
      assert.equal(getSupabaseWriteQueueStats().pending, 0);
      assert.equal(getSupabaseWriteQueueStats().retried, 0);
      assert.equal(supabaseWriteQueueHealthCheck().level, 'warn');

      // Subsequent enqueues with same invalid credentials are ignored immediately
      enqueueSupabaseWrite('volatile_test_auth_2', async () => { calls += 1; }, { label: 'secondWrite' });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(calls, 1);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      if (prevPat === undefined) delete process.env.SUPABASE_ACCESS_TOKEN; else process.env.SUPABASE_ACCESS_TOKEN = prevPat;
      clearSupabaseAuthInvalid();
      resetSupabaseWriteQueueForTests();
    }
    console.log('  [OK] Auth circuit-breaker & write-queue fail-fast verified');

    // Write queue must NOT loop 6 retries when PGRST205 / missing-table schema-cache error is thrown
    try {
      clearSupabaseAuthInvalid();
      clearSupabaseSchemaPending();
      resetSupabaseWriteQueueForTests();
      process.env.SUPABASE_URL = 'https://demo12345678.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'valid_looking_key_test';
      delete process.env.SUPABASE_ACCESS_TOKEN;

      let calls = 0;
      enqueueSupabaseWrite(
        'volatile_test_schema',
        async () => {
          calls += 1;
          throw new Error("volatile_security_state upsert failed: Could not find the table 'public.volatile_security_state' in the schema cache");
        },
        { label: 'saveVolatilePartsSchemaTest', maxAttempts: 6, backoffMs: [20, 20, 20] }
      );
      await new Promise((r) => setTimeout(r, 90));
      assert.equal(calls, 1, 'Queue should trip schema-pending breaker after first PGRST205 error without looping retries');
      assert.equal(isSupabaseSchemaPending(), true);
      assert.equal(getSupabaseWriteQueueStats().pending, 0);
      assert.equal(getSupabaseWriteQueueStats().retried, 0);
      assert.equal(supabaseWriteQueueHealthCheck().level, 'warn');

      enqueueSupabaseWrite('volatile_test_schema_2', async () => { calls += 1; }, { label: 'secondSchemaWrite' });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(calls, 1);

      clearSupabaseSchemaPending();
      assert.equal(isSupabaseSchemaPending(), false);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      if (prevPat === undefined) delete process.env.SUPABASE_ACCESS_TOKEN; else process.env.SUPABASE_ACCESS_TOKEN = prevPat;
      clearSupabaseAuthInvalid();
      resetSupabaseWriteQueueForTests();
    }
    console.log('  [OK] Schema-pending circuit-breaker (PGRST205) verified');
  }

  console.log('\nAll Stage 3 & Stage 4 repo, storage, and durable checks passed.');
}

main().catch((err) => {
  console.error('Stage 3 unit test failed:', err);
  process.exit(1);
});
