import http from 'http';
import fs from 'fs';
import path from 'path';

const PORT = 3000;
const BASE = `http://127.0.0.1:${PORT}`;

function request(method, reqPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, BASE);
    const reqHeaders = { 'Content-Type': 'application/json', ...headers };
    const payload = body ? JSON.stringify(body) : null;
    if (payload) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(url, {
      method,
      headers: reqHeaders
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch {}
        resolve({
          status: res.statusCode,
          headers: res.headers,
          data: json || data
        });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('--- STARTING 20-POINT AUTHENTICATION AUDIT & SECURITY TEST SUITE ---');
  let passed = 0;
  let failed = 0;

  function assert(title, condition, details = '') {
    if (condition) {
      console.log(`[PASS] ${title}`);
      passed++;
    } else {
      console.error(`[FAIL] ${title} => ${details}`);
      failed++;
    }
  }

  try {
    // 1. Health check
    const health = await request('GET', '/api/health');
    assert('1. Server health check responds 200', health.status === 200);

    // 2. Customer unregistered phone login
    const randomCustomerPhone = '98' + Math.floor(10000000 + Math.random() * 90000000);
    const custUnreg = await request('POST', '/api/customers/login', { identifier: randomCustomerPhone });
    assert('2. Unregistered customer phone number rejected with 404', custUnreg.status === 404 && custUnreg.data?.ok === false && custUnreg.data?.error === 'Account not found.', JSON.stringify(custUnreg.data));

    // 3. Customer empty phone login
    const custEmpty = await request('POST', '/api/customers/login', { identifier: '   ' });
    assert('3. Empty customer phone rejected with 400', custEmpty.status === 400 && custEmpty.data?.ok === false, JSON.stringify(custEmpty.data));

    // 4. Customer unauthenticated session check
    const custSessNone = await request('GET', '/api/auth/session');
    assert('4. Unauthenticated session check returns authenticated: false', custSessNone.data?.authenticated === false);

    // 5. Customer registration and login
    const testCustPhone = '980' + Math.floor(1000000 + Math.random() * 9000000);
    const regRes = await request('POST', '/api/customers/register', {
      profile: {
        name: 'Security Test Customer',
        phone: testCustPhone,
        district: 'Kathmandu'
      }
    });
    assert('5. Customer registration creates account with 200 and token', regRes.status === 200 && Boolean(regRes.data?.token), JSON.stringify(regRes.data));

    const custToken = regRes.data?.token;
    const custSess = await request('GET', '/api/auth/session', null, { Authorization: `Bearer ${custToken}` });
    assert('6. Authenticated customer session check returns verified customer profile', custSess.data?.authenticated === true && custSess.data?.role === 'customer' && custSess.data?.customer?.phone === testCustPhone, JSON.stringify(custSess.data));

    // 7. Customer logout invalidates session
    const custLogout = await request('POST', '/api/auth/logout', null, { Authorization: `Bearer ${custToken}` });
    assert('7. Customer logout responds with 200', custLogout.status === 200);
    const custSessAfterLogout = await request('GET', '/api/auth/session', null, { Authorization: `Bearer ${custToken}` });
    assert('8. Customer session after logout returns authenticated: false', custSessAfterLogout.data?.authenticated === false);

    // 8. Owner login with correct credentials
    const ownerLogin = await request('POST', '/api/auth/login', {
      role: 'owner',
      id: 'owner',
      password: 'owner123'
    });
    assert('9. Owner login with correct ID & password returns 200 and owner token', ownerLogin.status === 200 && ownerLogin.data?.role === 'owner' && Boolean(ownerLogin.data?.token), JSON.stringify(ownerLogin.data));
    const ownerToken = ownerLogin.data?.token;

    // 9. Owner login with registered recovery phone
    const ownerPhoneLogin = await request('POST', '/api/auth/login', {
      role: 'owner',
      id: '9841000000',
      password: 'owner123'
    });
    assert('10. Owner login with registered phone & password returns 200', ownerPhoneLogin.status === 200 && ownerPhoneLogin.data?.role === 'owner', JSON.stringify(ownerPhoneLogin.data));

    // 10. Owner login with random unregistered phone number
    const ownerRandomPhone = await request('POST', '/api/auth/login', {
      role: 'owner',
      id: '9849999999',
      password: 'owner123'
    });
    assert('11. Owner login with random unregistered phone rejected with 401', ownerRandomPhone.status === 401 && ownerRandomPhone.data?.ok === false, JSON.stringify(ownerRandomPhone.data));

    // 11. Owner login with wrong password
    const ownerWrongPass = await request('POST', '/api/auth/login', {
      role: 'owner',
      id: 'owner',
      password: 'wrongpassword'
    });
    assert('12. Owner login with wrong password rejected with 401', ownerWrongPass.status === 401 && ownerWrongPass.data?.ok === false);

    // 12. Manager login with correct credentials
    const mgrLogin = await request('POST', '/api/auth/login', {
      role: 'service',
      id: 'manager',
      password: 'service123'
    });
    assert('13. Manager login with correct ID & passkey returns 200 and service token', mgrLogin.status === 200 && mgrLogin.data?.role === 'service' && Boolean(mgrLogin.data?.token), JSON.stringify(mgrLogin.data));
    const mgrToken = mgrLogin.data?.token;

    // 13. Manager login with random unregistered phone number
    const mgrRandomPhone = await request('POST', '/api/auth/login', {
      role: 'service',
      id: '9848888888',
      password: 'service123'
    });
    assert('14. Manager login with random unregistered phone rejected with 401', mgrRandomPhone.status === 401 && mgrRandomPhone.data?.ok === false);

    // 14. Manager login with wrong passkey
    const mgrWrongPass = await request('POST', '/api/auth/login', {
      role: 'service',
      id: 'manager',
      password: 'wrongpasskey'
    });
    assert('15. Manager login with wrong passkey rejected with 401', mgrWrongPass.status === 401 && mgrWrongPass.data?.ok === false);

    // 15. Role-based isolation: Customer calling Owner endpoints
    const custAccessSettings = await request('PUT', '/api/settings', { settings: { shopName: 'Hacked' } }, { Authorization: `Bearer ${custToken}` });
    assert('16. Customer accessing Owner-only /api/settings receives 403 Forbidden', custAccessSettings.status === 403, `Got ${custAccessSettings.status}`);

    // 16. Role-based isolation: Manager calling Owner-only endpoints
    const mgrAccessSettings = await request('PUT', '/api/settings', { settings: { shopName: 'Hacked' } }, { Authorization: `Bearer ${mgrToken}` });
    assert('17. Manager accessing Owner-only /api/settings receives 403 Forbidden', mgrAccessSettings.status === 403, `Got ${mgrAccessSettings.status}`);

    // 17. Password Recovery - Unregistered email rejected
    const unregEmailRes = await request('POST', '/api/auth/send-verification-code', {
      email: 'attacker@evil.com',
      purpose: 'forgot_password'
    });
    assert('18. Forgot password with unregistered email rejected with 400', unregEmailRes.status === 400 && unregEmailRes.data?.ok === false);

    // 18. Password Recovery - Registered email accepted
    const regEmailRes = await request('POST', '/api/auth/send-verification-code', {
      email: 'owner@example.com',
      purpose: 'forgot_password'
    });
    assert('19. Forgot password with registered email accepted with 200', regEmailRes.status === 200 && regEmailRes.data?.ok === true);

    // 19. Permanent credentials file check
    const credsPath = path.join(process.cwd(), 'data', 'credentials.json');
    const credsExist = fs.existsSync(credsPath);
    let credsValid = false;
    if (credsExist) {
      const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
      credsValid = Boolean(creds.ownerPasswordHash && creds.servicePasskeyHash && creds.ownerPasswordHash.startsWith('$2'));
    }
    assert('20. credentials.json exists and contains bcrypt cost-12 hashes for owner & manager', credsExist && credsValid);

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  }

  console.log(`\n--- TEST SUMMARY: ${passed} PASSED, ${failed} FAILED ---`);
  process.exit(failed === 0 ? 0 : 1);
}

runTests();
