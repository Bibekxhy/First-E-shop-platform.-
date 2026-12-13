// MANUAL TOOL (not run by CI): start the shop with `npm run dev` first, then run `node scripts/manual/realtime-devices.mjs`. Newer automated checks that CI runs are in scripts/ci/e2e.mjs.
// Multi-Device Real-Time Synchronization Test Suite
// Simulates concurrent devices:
// - Device 1: Owner on Laptop / Admin Phone
// - Device 2: Customer A on iPhone (Safari)
// - Device 3: Customer B on Android Phone (Chrome)
// - Device 4: Delivery / Customer Service Manager Desk

import http from 'http';

const BASE_URL = 'http://localhost:3000';

function makeRequest(path, options = {}) {
  const url = new URL(path, BASE_URL);
  const headers = options.headers || {};
  let body = options.body;
  if (body && typeof body === 'object') {
    body = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }

  return new Promise((resolve, reject) => {
    const req = http.request(
      url,
      {
        method: options.method || 'GET',
        headers
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          let data;
          try {
            data = JSON.parse(raw);
          } catch {
            data = raw;
          }
          resolve({ status: res.statusCode, headers: res.headers, data });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function listenSSE(clientName, userAgent, onEvent) {
  const url = new URL('/api/sync/stream', BASE_URL);
  const req = http.request(url, {
    method: 'GET',
    headers: {
      'User-Agent': userAgent,
      'Accept': 'text/event-stream'
    }
  }, (res) => {
    let buffer = '';
    res.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n\n');
      buffer = lines.pop(); // keep remainder
      for (const block of lines) {
        for (const line of block.split('\n')) {
          if (line.startsWith('data: ')) {
            try {
              const parsed = JSON.parse(line.slice(6));
              onEvent(parsed);
            } catch {}
          }
        }
      }
    });
  });
  req.on('error', (err) => {
    console.warn(`[${clientName}] SSE connection notice:`, err.message);
  });
  req.end();
  return req;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function record(testName, passed, details) {
  results.push({ testName, passed, details });
  const statusMark = passed ? '✅ PASS' : '❌ FAIL';
  console.log(`${statusMark}: ${testName} - ${details}`);
}

async function runMultiDeviceTest() {
  console.log('================================================================');
  console.log('Starting Kathmandu Fashion Shop Multi-Device Real-Time Test Suite');
  console.log('================================================================\n');

  // 1. Device 2 (Customer A on iPhone Safari) connects to real-time server stream
  const customerAEvents = [];
  const sseCustomerA = listenSSE(
    'Customer A (iPhone Safari)',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
    (data) => {
      customerAEvents.push({ timestamp: Date.now(), data });
    }
  );

  // 2. Device 3 (Customer B on Android Chrome) connects to real-time server stream
  const customerBEvents = [];
  const sseCustomerB = listenSSE(
    'Customer B (Samsung Galaxy Android Chrome)',
    'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 Chrome/123.0 Mobile Safari/537.36',
    (data) => {
      customerBEvents.push({ timestamp: Date.now(), data });
    }
  );

  // 3. Device 4 (Manager Delivery Desk) connects to real-time server stream
  const managerEvents = [];
  const sseManager = listenSSE(
    'Manager Desk (Desktop Chrome)',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/123.0 Safari/537.36',
    (data) => {
      managerEvents.push({ timestamp: Date.now(), data });
    }
  );

  // Wait 300ms for connections to be registered on server
  await sleep(300);
  record(
    'Multi-Device SSE Connections Established',
    customerAEvents.length > 0 && customerBEvents.length > 0 && managerEvents.length > 0,
    `Initial handshake received on iPhone, Android, and Desktop.`
  );

  // 4. Device 1: Owner logs in securely
  const ownerLoginRes = await makeRequest('/api/auth/login', {
    method: 'POST',
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' },
    body: { role: 'owner', id: 'owner', password: '1234' }
  });
  const ownerToken = ownerLoginRes.data?.token;
  record('Device 1 (Owner) Authenticates via Server Session', Boolean(ownerToken), `Owner session token issued.`);

  // Fetch current catalog to base updates on
  const initialSync = await makeRequest('/api/sync?gv=0&sv=0&ov=0');
  const existingGroups = Array.isArray(initialSync.data?.groups) ? initialSync.data.groups : [];

  // 5. Owner adds a brand new product to catalog in real time
  const newProductId = `item-live-${Date.now()}`;
  const newProductName = 'Realtime Signature Pashmina Jacket';
  const newProductPrice = 3499;

  const updatedGroups = [
    {
      id: `grp-live-${Date.now()}`,
      name: "Men's EXCLUSIVE PASHMINA",
      category: 'jacket',
      gender: 'men',
      defaultPrice: newProductPrice,
      items: [
        {
          id: newProductId,
          name: newProductName,
          price: newProductPrice,
          category: 'jacket',
          gender: 'men',
          imageUrl: 'https://images.unsplash.com/photo-1544441893-675973e31985?auto=format&fit=crop&w=600&q=80',
          availableSizes: ['M', 'L', 'XL'],
          token: '998811P',
          createdAt: new Date().toISOString()
        }
      ]
    },
    ...existingGroups
  ];

  const beforeUpdate = Date.now();
  customerAEvents.length = 0;
  customerBEvents.length = 0;

  // Owner submits new catalog to server
  const putCatalogRes = await makeRequest('/api/groups', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: { groups: updatedGroups }
  });
  record('Owner Posts New Product to Server (/api/groups)', putCatalogRes.status === 200, `Catalog version: ${putCatalogRes.data?.gv}`);

  // Wait 150ms for push broadcast
  await sleep(150);
  const elapsedToPush = Date.now() - beforeUpdate;

  // 6. Verify Customer A (iPhone) and Customer B (Android) received the real-time event instantly
  const gotPushA = customerAEvents.some((e) => e.data?.type === 'groups');
  const gotPushB = customerBEvents.some((e) => e.data?.type === 'groups');
  record(
    'Instant Real-Time Push to Customer Phones',
    gotPushA && gotPushB,
    `Delivered to iPhone & Android within ${elapsedToPush}ms via Server-Sent Events.`
  );

  // 7. Customer A on iPhone immediately syncs catalog
  const customerASync = await makeRequest('/api/sync?gv=0', {
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)'
    }
  });
  const customerAGroups = customerASync.data?.groups || [];
  const foundOnPhoneA = customerAGroups.some((g) =>
    g.items?.some((it) => it.id === newProductId && it.name === newProductName)
  );
  record(
    'Customer A on iPhone Immediately Sees New Product',
    foundOnPhoneA,
    `Product "${newProductName}" (Rs. ${newProductPrice}) is live and visible on iPhone.`
  );

  // 8. Customer B on Android Phone immediately syncs catalog
  const customerBSync = await makeRequest('/api/sync?gv=0', {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14; SM-S928B) Chrome/123.0'
    }
  });
  const customerBGroups = customerBSync.data?.groups || [];
  const foundOnPhoneB = customerBGroups.some((g) =>
    g.items?.some((it) => it.id === newProductId && it.name === newProductName)
  );
  record(
    'Customer B on Android Phone Immediately Sees New Product',
    foundOnPhoneB,
    `Product "${newProductName}" (Rs. ${newProductPrice}) is live and visible on Android.`
  );

  // 9. Customer A registers & logs in on iPhone, then orders the new product
  const custAPhone = '98' + Math.floor(10000000 + Math.random() * 90000000).toString().slice(0, 8);
  const regCustA = await makeRequest('/api/customers/register', {
    method: 'POST',
    body: {
      profile: {
        name: 'Prashant Thapa',
        phone: custAPhone,
        district: 'Kathmandu',
        municipality: 'Kathmandu Metro',
        wardNo: '4',
        password: 'PassCustA2026!'
      }
    }
  });
  const custAToken = regCustA.data?.token;
  const custANumber = regCustA.data?.customer?.customerNumber;
  record('Customer A Registers on iPhone', Boolean(custAToken), `Customer Number: ${custANumber}`);

  // Manager event counter reset
  managerEvents.length = 0;

  // Customer A places the order for the new product
  const customerOrderId = `ord-realtime-${Date.now()}`;
  const orderRes = await makeRequest('/api/orders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${custAToken}` },
    body: {
      orders: [
        {
          id: customerOrderId,
          orderNumber: 1089,
          customerNumber: custANumber,
          customerName: 'Prashant Thapa',
          phone: custAPhone,
          district: 'Kathmandu',
          municipality: 'Kathmandu Metro',
          wardNo: '4',
          totalPrice: newProductPrice,
          status: 'pending',
          items: [
            {
              productId: newProductId,
              name: newProductName,
              price: newProductPrice,
              quantity: 1,
              selectedSize: 'L',
              category: 'jacket'
            }
          ],
          createdAt: new Date().toISOString()
        }
      ]
    }
  });
  record('Customer A Places Order for New Product from iPhone', orderRes.status === 200, `Order ID: ${customerOrderId}`);

  // Wait 150ms for push to manager & owner
  await sleep(150);

  // 10. Manager receives real-time SSE push for the order
  const managerGotOrderPush = managerEvents.some((e) => e.data?.type === 'orders');
  record(
    'Manager Desk Receives Instant Real-Time Order Notification',
    managerGotOrderPush,
    `Delivery desk notified in real time when order was placed.`
  );

  // Manager logs in and verifies order appears on desk
  const managerLogin = await makeRequest('/api/auth/login', {
    method: 'POST',
    body: { role: 'service', id: 'manager', password: 'service123' }
  });
  const managerToken = managerLogin.data?.token;

  const managerOrdersSync = await makeRequest('/api/sync?ov=-1', {
    headers: { Authorization: `Bearer ${managerToken}` }
  });
  const allOrdersOnDesk = managerOrdersSync.data?.orders || [];
  const orderOnDesk = allOrdersOnDesk.find((o) => o.id === customerOrderId);
  record(
    'Manager Desk Sees Order with Customer & Product Details',
    Boolean(orderOnDesk && orderOnDesk.totalPrice === newProductPrice),
    `Customer: ${orderOnDesk?.customerName}, Item: ${newProductName}, Price: Rs. ${orderOnDesk?.totalPrice}`
  );

  // 11. Customer B (different phone) syncs orders: MUST NOT see Customer A's order
  const custBPhone = '98' + Math.floor(10000000 + Math.random() * 90000000).toString().slice(0, 8);
  const regCustB = await makeRequest('/api/customers/register', {
    method: 'POST',
    body: {
      profile: {
        name: 'Sunita Rai',
        phone: custBPhone,
        district: 'Lalitpur',
        municipality: 'Lalitpur Metro',
        wardNo: '2',
        password: 'PassCustB2026!'
      }
    }
  });
  const custBToken = regCustB.data?.token;

  const custBOrdersSync = await makeRequest('/api/sync?ov=-1', {
    headers: { Authorization: `Bearer ${custBToken}` }
  });
  const custBOrders = custBOrdersSync.data?.orders || [];
  const leakFound = custBOrders.some((o) => o.id === customerOrderId || o.customerNumber === custANumber);
  record(
    'Customer Privacy & Isolation Preserved Across Devices',
    !leakFound,
    `Customer B sees 0 of Customer A's orders. Absolute account isolation verified.`
  );

  // 12. Cleanup open SSE listeners
  sseCustomerA.destroy();
  sseCustomerB.destroy();
  sseManager.destroy();

  console.log('\n================================================================');
  const allPassed = results.every((r) => r.passed);
  const passCount = results.filter((r) => r.passed).length;
  console.log(`Total Multi-Device Real-Time Tests: ${results.length} | Passed: ${passCount} | Failed: ${results.length - passCount}`);
  console.log(`Final Outcome: ${allPassed ? 'ALL REAL-TIME MULTI-DEVICE TESTS PASSED ✅' : 'FAILURES DETECTED ❌'}`);
  console.log('================================================================\n');

  process.exit(allPassed ? 0 : 1);
}

runMultiDeviceTest().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
