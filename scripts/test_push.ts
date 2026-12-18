// Tests for Web Push notification workflow:
// 1. Grouping multiple orders for the same customer into ONE notification
// 2. Exact message wording for 1 order vs multiple orders (Accepted & Completed)
// 3. Don't-send-twice milestone deduplication logic
// 4. Device subscription management, endpoint deduping, and 404/410 pruning
// 5. VAPID key safety (private key is never leaked)

import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  initPushService,
  getVapidPublicKey,
  addSubscription,
  removeSubscription,
  formatMilestoneMessage,
  sendOrderTransitionPush,
  isOrderAlreadyPushed,
  getPushStore,
  isSafePushEndpoint,
  isPrivateOrReservedIp
} from '../src/push/serverPush.ts';

const check = (label: string, ok: boolean) => {
  assert.ok(ok, label);
  console.log(`[PASS] ${label}`);
};

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-test-'));

try {
  // ── 1. VAPID Key Generation & Privacy ──────────────────────────────────────
  const { publicKey } = initPushService({
    dataDir: tmpDir,
    shopEmail: 'test@shop.com'
  });

  check('VAPID public key generated and is valid length', typeof publicKey === 'string' && publicKey.length > 30);
  check('getVapidPublicKey() returns public key', getVapidPublicKey() === publicKey);

  const vapidFile = path.join(tmpDir, 'vapid.json');
  check('vapid.json exists on disk', fs.existsSync(vapidFile));
  const vapidOnDisk = JSON.parse(fs.readFileSync(vapidFile, 'utf8'));
  check('vapid.json has privateKey stored safely on disk', Boolean(vapidOnDisk.privateKey));
  check('Public key route method never leaks privateKey', !getVapidPublicKey().includes(vapidOnDisk.privateKey));

  // ── 2. Message Formatting & Exact Wording ───────────────────────────────────
  const customer = { customerNumber: 'NP-100200', name: 'Suman Shrestha' };

  // Single order accepted
  const singleAccepted = formatMilestoneMessage({
    orders: [{ id: 'ord-1', orderNumber: 1, customerNumber: 'NP-100200' }],
    transition: 'out_for_delivery',
    customer,
    shopName: 'TrendWear Nepal'
  });
  check('Single accepted title is "Your order #1 accepted ✅"', singleAccepted.title === 'Your order #1 accepted ✅');
  check('Single accepted body is short (shop name when no items)', singleAccepted.body.includes('TrendWear Nepal'));
  check('Single accepted tag is dispatch-1', singleAccepted.tag === 'dispatch-1');

  // Single order accepted with rider
  const singleAcceptedWithRider = formatMilestoneMessage({
    orders: [{ id: 'ord-1', orderNumber: 1, customerNumber: 'NP-100200', assignedRider: '9841234567' }],
    transition: 'out_for_delivery',
    customer,
    shopName: 'TrendWear Nepal'
  });
  check('Accepted push stays short (no long text)', singleAcceptedWithRider.body.length < 60 && singleAcceptedWithRider.body.includes('9841234567'));

  // Multiple orders accepted at once (grouped)
  const multiAccepted = formatMilestoneMessage({
    orders: [
      { id: 'ord-1', orderNumber: 1, customerNumber: 'NP-100200' },
      { id: 'ord-2', orderNumber: 2, customerNumber: 'NP-100200' },
      { id: 'ord-3', orderNumber: 3, customerNumber: 'NP-100200' }
    ],
    transition: 'out_for_delivery',
    customer,
    shopName: 'TrendWear Nepal'
  });
  check('Multiple accepted title is "Your 3 orders accepted ✅"', multiAccepted.title === 'Your 3 orders accepted ✅');
  check('Multiple accepted body lists all order numbers', multiAccepted.body.includes('#1, #2, #3'));
  check('Multiple accepted tag is dispatch-1-2-3', multiAccepted.tag === 'dispatch-1-2-3');

  // Single order completed
  const singleDone = formatMilestoneMessage({
    orders: [{ id: 'ord-1', orderNumber: 1, customerNumber: 'NP-100200' }],
    transition: 'completed',
    customer,
    shopName: 'TrendWear Nepal'
  });
  check('Single completed title is "Your order #1 completed ✅"', singleDone.title === 'Your order #1 completed ✅');
  check('Single completed body has thank you note', singleDone.body.includes('TrendWear Nepal'));
  check('Single completed tag is completed-1', singleDone.tag === 'completed-1');

  // Multiple orders completed at once (grouped)
  const multiDone = formatMilestoneMessage({
    orders: [
      { id: 'ord-1', orderNumber: 1, customerNumber: 'NP-100200' },
      { id: 'ord-2', orderNumber: 2, customerNumber: 'NP-100200' }
    ],
    transition: 'completed',
    customer,
    shopName: 'TrendWear Nepal'
  });
  check('Multiple completed title is "Your 2 orders completed ✅"', multiDone.title === 'Your 2 orders completed ✅');
  check('Multiple completed body lists orders and thanks customer', multiDone.body.includes('#1, #2'));
  check('Multiple completed tag is completed-1-2', multiDone.tag === 'completed-1-2');

  // ── 3. Subscription Storage & Device Management ─────────────────────────────
  const mockSub1 = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/device-token-1',
    keys: { p256dh: 'mock-p256dh-1', auth: 'mock-auth-1' }
  };
  const mockSub2 = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/device-token-2',
    keys: { p256dh: 'mock-p256dh-2', auth: 'mock-auth-2' }
  };

  addSubscription('NP-100200', mockSub1, 'Mozilla/5.0 iPhone');
  addSubscription('NP-100200', mockSub2, 'Mozilla/5.0 Android');

  let store = getPushStore();
  check('Customer has 2 devices registered', store.subscriptions['NP-100200']?.length === 2);

  // Endpoint deduplication: re-adding mockSub1 should update, not create 3rd device
  addSubscription('NP-100200', mockSub1, 'Mozilla/5.0 iPhone Updated');
  store = getPushStore();
  check('Re-adding same endpoint updates and deduplicates', store.subscriptions['NP-100200']?.length === 2);

  // Unsubscribe device 1
  removeSubscription('NP-100200', mockSub1.endpoint);
  store = getPushStore();
  check('Unsubscribe removes target endpoint', store.subscriptions['NP-100200']?.length === 1 && store.subscriptions['NP-100200'][0].endpoint === mockSub2.endpoint);

  // Add back device 1
  addSubscription('NP-100200', mockSub1, 'Mozilla/5.0 iPhone');

  // ── 4. Sending, Grouping & Don't-Send-Twice Logic with Fake Web-Push ──────────
  const sentNotifications: { sub: any; payload: any }[] = [];
  const fakeSender = {
    sendNotification: async (sub: any, payload: string) => {
      sentNotifications.push({ sub, payload: JSON.parse(payload) });
      return { statusCode: 201 };
    }
  };

  const testOrders = [
    { id: 'order-10', orderNumber: 10, customerNumber: 'NP-100200' },
    { id: 'order-11', orderNumber: 11, customerNumber: 'NP-100200' }
  ];

  check('Order 10 not pushed yet', !isOrderAlreadyPushed('order-10', 'dispatched'));

  // First dispatch: should send 1 notification per subscribed device (2 devices = 2 sends with same combined payload)
  const sentCount1 = await sendOrderTransitionPush({
    orders: testOrders,
    transition: 'out_for_delivery',
    customer,
    shopName: 'TrendWear Nepal',
    senderOverride: fakeSender
  });

  check('Push sent to all customer devices', sentCount1 === 2);
  check('Sent notification has combined title', sentNotifications[0].payload.title === 'Your 2 orders accepted ✅');
  check('Sent notification has dispatch-10-11 tag', sentNotifications[0].payload.tag === 'dispatch-10-11');
  check('Order 10 now marked as pushed', isOrderAlreadyPushed('order-10', 'dispatched'));
  check('Order 11 now marked as pushed', isOrderAlreadyPushed('order-11', 'dispatched'));

  // Second dispatch attempt for same orders: MUST NOT SEND AGAIN
  sentNotifications.length = 0;
  const sentCount2 = await sendOrderTransitionPush({
    orders: testOrders,
    transition: 'out_for_delivery',
    customer,
    shopName: 'TrendWear Nepal',
    senderOverride: fakeSender
  });

  check("Don't-send-twice: second attempt sends 0 pushes", sentCount2 === 0);
  check('No duplicate notification emitted', sentNotifications.length === 0);

  // Completing the same orders is a DIFFERENT milestone: should push completed
  const sentCount3 = await sendOrderTransitionPush({
    orders: testOrders,
    transition: 'completed',
    customer,
    shopName: 'TrendWear Nepal',
    senderOverride: fakeSender
  });

  check('Completed milestone fires properly', sentCount3 === 2);
  check('Completed title is "Your 2 orders completed ✅"', sentNotifications[0].payload.title === 'Your 2 orders completed ✅');
  check('Order 10 now marked as completed in milestones', isOrderAlreadyPushed('order-10', 'completed'));

  // Second completed attempt: MUST NOT SEND AGAIN
  const sentCount4 = await sendOrderTransitionPush({
    orders: testOrders,
    transition: 'completed',
    customer,
    shopName: 'TrendWear Nepal',
    senderOverride: fakeSender
  });
  check("Don't-send-twice: duplicate completion attempt sends 0 pushes", sentCount4 === 0);

  // ── 5. Dead Endpoint Pruning on 404 / 410 ────────────────────────────────────
  const deadSender = {
    sendNotification: async (sub: any) => {
      if (sub.endpoint.includes('device-token-1')) {
        const err: any = new Error('Not Found');
        err.statusCode = 410; // Gone / Unregistered
        throw err;
      }
      return { statusCode: 201 };
    }
  };

  const newOrder = [{ id: 'order-12', orderNumber: 12, customerNumber: 'NP-100200' }];
  await sendOrderTransitionPush({
    orders: newOrder,
    transition: 'out_for_delivery',
    customer,
    shopName: 'TrendWear Nepal',
    senderOverride: deadSender
  });

  store = getPushStore();
  const remainingEndpoints = (store.subscriptions['NP-100200'] || []).map((s) => s.endpoint);
  check('Expired endpoint with 410 status automatically pruned', !remainingEndpoints.includes(mockSub1.endpoint));
  check('Valid endpoint kept in store', remainingEndpoints.includes(mockSub2.endpoint));

  // ── 6. SSRF Endpoint & Reserved-IP Protection ────────────────────────────────
  const badEndpoints = [
    'http://169.254.169.254/latest/meta-data/',
    'http://127.0.0.1:3000/api/owner/customers',
    'https://127.0.0.1/push',
    'https://10.0.0.5/push',
    'https://192.168.1.10/push',
    'https://[::1]/push',
    'https://localhost/push',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://service.internal/hook',
    'https://user:pass@fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'http://fcm.googleapis.com/fcm/send/abc'
  ];
  for (const bad of badEndpoints) {
    check(`SSRF blocked: ${bad}`, !isSafePushEndpoint(bad));
    check(
      `addSubscription rejects SSRF endpoint: ${bad}`,
      !addSubscription('NP-100200', { endpoint: bad, keys: { p256dh: 'mock-p256dh-1', auth: 'mock-auth-1' } })
    );
  }
  check('Valid public HTTPS push endpoint accepted', isSafePushEndpoint('https://fcm.googleapis.com/fcm/send/abc123'));
  check('Private/reserved IPv4 & IPv6 detection works', isPrivateOrReservedIp('169.254.169.254') && isPrivateOrReservedIp('127.0.0.1') && isPrivateOrReservedIp('10.2.3.4') && isPrivateOrReservedIp('::1') && isPrivateOrReservedIp('::ffff:127.0.0.1') && !isPrivateOrReservedIp('142.250.190.46'));

  console.log('\nAll Web Push checks passed with 100% success!\n');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
