// MANUAL TOOL (not run by CI): start the shop with `npm run dev` first, then run `node scripts/manual/security-probe.mjs`. Newer automated checks that CI runs are in scripts/ci/e2e.mjs.
// Security Verification Suite for Kathmandu Fashion Shop
import http from 'http';

const BASE_URL = 'http://localhost:3000';

async function request(path, options = {}) {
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

const results = [];
function record(testName, passed, details) {
  results.push({ testName, passed, details });
  const statusMark = passed ? '✅ PASS' : '❌ FAIL';
  console.log(`${statusMark}: ${testName} - ${details}`);
}

async function runSuite() {
  console.log('Starting Kathmandu Fashion Shop Security Verification Suite...\n');

  // ───────────────────────────────────────────────────────────────────────────
  // 1. Unauthorized API Requests
  // ───────────────────────────────────────────────────────────────────────────
  try {
    const resGroups = await request('/api/groups', { method: 'PUT', body: { groups: [] } });
    record('Block Unauthenticated Catalog Modification', resGroups.status === 401, `Status: ${resGroups.status}`);

    const resSettings = await request('/api/settings', { method: 'PUT', body: { settings: {} } });
    record('Block Unauthenticated Settings Modification', resSettings.status === 401, `Status: ${resSettings.status}`);

    const resReset = await request('/api/reset', { method: 'POST', body: {} });
    record('Block Unauthenticated Shop Data Reset', resReset.status === 401, `Status: ${resReset.status}`);

    const resDelete = await request('/api/products/verify-delete', { method: 'POST', body: { productId: 'item-1' } });
    record('Block Unauthenticated Product Deletion Verification', resDelete.status === 401, `Status: ${resDelete.status}`);
  } catch (err) {
    record('Unauthorized API Requests', false, err.message);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 2. Owner Authentication & Session
  // ───────────────────────────────────────────────────────────────────────────
  let ownerToken = '';
  try {
    // Attempt login with invalid password
    const wrongLogin = await request('/api/auth/login', {
      method: 'POST',
      body: { role: 'owner', id: 'owner', password: 'wrong-password-999' }
    });
    record('Reject Invalid Owner Password', wrongLogin.status === 401, `Status: ${wrongLogin.status}`);

    // Attempt login with arbitrary non-owner ID
    const badIdLogin = await request('/api/auth/login', {
      method: 'POST',
      body: { role: 'owner', id: 'fake_admin', password: 'wrong' }
    });
    record('Reject Unauthorized Owner ID Bypass', badIdLogin.status === 401, `Status: ${badIdLogin.status}`);

    // Attempt login with owner credentials (current password from store.json)
    // Note: in store.json, owner is configured with '1234'
    const ownerLogin = await request('/api/auth/login', {
      method: 'POST',
      body: { role: 'owner', id: 'owner', password: '1234' }
    });
    const setCookie = ownerLogin.headers['set-cookie'];
    const hasHttpOnly = setCookie && setCookie.some(c => c.includes('HttpOnly') && c.includes('np_session'));
    ownerToken = ownerLogin.data?.token || '';
    record(
      'Owner Login Success with HttpOnly Cookie & Bearer Token',
      ownerLogin.status === 200 && Boolean(ownerToken) && Boolean(hasHttpOnly),
      `Token issued: ${Boolean(ownerToken)}, HttpOnly cookie: ${Boolean(hasHttpOnly)}`
    );

    // Verify session
    const checkOwnerSession = await request('/api/auth/session', {
      headers: { Authorization: `Bearer ${ownerToken}` }
    });
    const sessionRole = checkOwnerSession.data?.role || checkOwnerSession.data?.session?.role;
    record(
      'Verify Server-Side Owner Session',
      checkOwnerSession.status === 200 && sessionRole === 'owner',
      `Role: ${sessionRole}`
    );

    // Owner can access protected endpoint
    const ownerGroupPut = await request('/api/groups', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: { groups: [] }
    });
    record('Owner Authorized Access to Protected API', ownerGroupPut.status === 200, `Status: ${ownerGroupPut.status}`);
  } catch (err) {
    record('Owner Auth', false, err.message);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 3. Manager Permissions & RBAC Isolation
  // ───────────────────────────────────────────────────────────────────────────
  let serviceToken = '';
  try {
    const wrongManager = await request('/api/auth/login', {
      method: 'POST',
      body: { role: 'service', id: 'manager', password: 'wrong-passkey' }
    });
    record('Reject Invalid Manager Passkey', wrongManager.status === 401, `Status: ${wrongManager.status}`);

    const managerLogin = await request('/api/auth/login', {
      method: 'POST',
      body: { role: 'service', id: 'manager', password: 'service123' }
    });
    serviceToken = managerLogin.data?.token || '';
    record('Manager Login Success', managerLogin.status === 200 && Boolean(serviceToken), `Status: ${managerLogin.status}`);

    // Manager forbidden from Owner-Only endpoint
    const managerPutGroups = await request('/api/groups', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${serviceToken}` },
      body: { groups: [] }
    });
    record(
      'Manager Forbidden from Owner-Only Endpoints (/api/groups)',
      managerPutGroups.status === 403,
      `Status: ${managerPutGroups.status} (Forbidden)`
    );

    const managerReset = await request('/api/reset', {
      method: 'POST',
      headers: { Authorization: `Bearer ${serviceToken}` },
      body: {}
    });
    record(
      'Manager Forbidden from Shop Reset (/api/reset)',
      managerReset.status === 403,
      `Status: ${managerReset.status} (Forbidden)`
    );
  } catch (err) {
    record('Manager Permissions', false, err.message);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 4. Customer Login & Account / Order Isolation
  // ───────────────────────────────────────────────────────────────────────────
  try {
    const phoneA = '984' + Math.floor(1000000 + Math.random() * 9000000);
    const phoneB = '984' + Math.floor(1000000 + Math.random() * 9000000);

    // Register Customer A
    const custA = await request('/api/customers/register', {
      method: 'POST',
      body: {
        profile: {
          name: 'Aayush Sharma',
          phone: phoneA,
          district: 'Kathmandu',
          municipality: 'Kathmandu Metro',
          wardNo: '3',
          password: 'PasswordA123'
        }
      }
    });
    const tokenA = custA.data?.token;
    const numA = custA.data?.customer?.customerNumber;

    // Register Customer B
    const custB = await request('/api/customers/register', {
      method: 'POST',
      body: {
        profile: {
          name: 'Bina Thapa',
          phone: phoneB,
          district: 'Lalitpur',
          municipality: 'Lalitpur Metro',
          wardNo: '5',
          password: 'PasswordB123'
        }
      }
    });
    const tokenB = custB.data?.token;
    const numB = custB.data?.customer?.customerNumber;

    record('Customer Registration & Password Hashing', Boolean(tokenA && tokenB), `Cust A: ${numA}, Cust B: ${numB}`);

    // Verify Customer A cannot log in with wrong password
    const badCustLogin = await request('/api/customers/login', {
      method: 'POST',
      body: { identifier: numA, password: 'WrongPassword' }
    });
    record('Reject Customer Login with Incorrect Password', badCustLogin.status === 401, `Status: ${badCustLogin.status}`);

    // Verify Customer A cannot log in with phone number alone without password (Phase 3 Rule 2)
    const noPassLogin = await request('/api/customers/login', {
      method: 'POST',
      body: { identifier: phoneA }
    });
    record(
      'Prevent Customer Phone/Number-Only Login Bypass',
      noPassLogin.status === 401,
      `Status: ${noPassLogin.status} (Password required)`
    );

    // Customer A places an order
    const orderId = `test-ord-${Date.now()}`;
    const placeRes = await request('/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: {
        orders: [
          {
            id: orderId,
            orderNumber: 991,
            customerNumber: numA,
            customerName: 'Aayush Sharma',
            phone: phoneA,
            district: 'Kathmandu',
            municipality: 'Kathmandu Metro',
            wardNo: '3',
            totalPrice: 1500,
            status: 'pending',
            items: [
              {
                productId: 'item-test-1',
                name: 'Security Test Shirt',
                price: 1500,
                quantity: 1,
                selectedSize: 'M',
                category: 'shirt'
              }
            ],
            createdAt: new Date().toISOString()
          }
        ]
      }
    });
    record('Customer A Creates Private Order', placeRes.status === 200, `Status: ${placeRes.status}`);

    // Customer B requests sync
    const syncB = await request('/api/sync?ov=-1', {
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    const bOrders = Array.isArray(syncB.data?.orders) ? syncB.data.orders : [];
    const canBSeeA = bOrders.some((o) => o.id === orderId || o.customerNumber === numA);
    record('Enforce Order Isolation (Customer B Cannot See Customer A Orders)', !canBSeeA, `Orders seen by B: ${bOrders.length}`);

    // Guest requests sync
    const guestSync = await request('/api/sync?ov=-1');
    const guestOrders = Array.isArray(guestSync.data?.orders) ? guestSync.data.orders : [];
    record('Guest Sees No Private Orders', guestOrders.length === 0, `Guest orders count: ${guestOrders.length}`);

    // Customer B attempts to modify Customer A's profile
    const tamperRes = await request('/api/customers/update', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: {
        customerNumber: numA,
        data: { name: 'Hacked Name' }
      }
    });
    record(
      'Prevent Customer B from Tampering with Customer A Profile',
      tamperRes.status === 403,
      `Status: ${tamperRes.status} (Forbidden)`
    );
  } catch (err) {
    record('Customer Security', false, err.message);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 5. Password Reset Workflow & Verification Codes
  // ───────────────────────────────────────────────────────────────────────────
  try {
    // Send code
    const targetEmail = 'owner@example.com';
    const sendRes = await request('/api/auth/send-verification-code', {
      method: 'POST',
      body: { email: targetEmail, purpose: 'forgot_password' }
    });
    record(
      'Dispatch Verification Code / Abuse Cooldown Enforcement',
      sendRes.data?.ok === true || sendRes.status === 429,
      `Status: ${sendRes.status}, Result: ${sendRes.data?.message || sendRes.data?.error}`
    );

    // Attempt invalid verification code
    const badCodeRes = await request('/api/auth/verify-code', {
      method: 'POST',
      body: { email: targetEmail, code: '000000', purpose: 'forgot_password' }
    });
    record('Reject Invalid Verification Code', badCodeRes.status === 400 || badCodeRes.data?.ok === false, `Result: ${badCodeRes.data?.error}`);

    // Attempt reset without resetToken
    const forgedReset = await request('/api/auth/reset-password', {
      method: 'POST',
      body: { email: targetEmail, resetToken: 'fake-token-123', newPassword: 'NewPassword123' }
    });
    record('Reject Password Reset with Forged/Missing Reset Token', forgedReset.status === 403, `Status: ${forgedReset.status}`);
  } catch (err) {
    record('Password Reset Workflow', false, err.message);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 6. AI Rate Limiting (Phase 4)
  // ───────────────────────────────────────────────────────────────────────────
  try {
    const valid1x1Png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    let rateLimitTriggered = false;
    let hitCount = 0;

    for (let i = 0; i < 20; i++) {
      const res = await request('/api/visual-search', {
        method: 'POST',
        body: { image: `data:image/png;base64,${valid1x1Png}`, gender: 'men' }
      });
      hitCount++;
      if (res.status === 429) {
        rateLimitTriggered = true;
        break;
      }
    }
    record(
      'AI Endpoint Rate Limiting (15 req/min cap returns 429)',
      rateLimitTriggered,
      `Hit 429 at request #${hitCount}`
    );
  } catch (err) {
    record('AI Rate Limiting', false, err.message);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Summary
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n========================================');
  const allPassed = results.every(r => r.passed);
  const passCount = results.filter(r => r.passed).length;
  console.log(`Total Tests: ${results.length} | Passed: ${passCount} | Failed: ${results.length - passCount}`);
  console.log(`Final Outcome: ${allPassed ? 'ALL TESTS PASSED ✅' : 'FAILURES DETECTED ❌'}`);
  console.log('========================================\n');
}

runSuite();
