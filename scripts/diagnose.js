import http from 'http';
import fs from 'fs';

function request(method, path, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, 'http://127.0.0.1:3000');
    const reqHeaders = { 'Content-Type': 'application/json', ...headers };
    const payload = body ? JSON.stringify(body) : null;
    if (payload) reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    const req = http.request(url, { method, headers: reqHeaders }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch {}
        resolve({ status: res.statusCode, data: json || data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function run() {
  const custUnreg = await request('POST', '/api/customers/login', { identifier: '9899999999' });
  console.log('custUnreg:', custUnreg);

  const regRes = await request('POST', '/api/customers/register', {
    profile: { name: 'Test Cust', phone: '9812345678', district: 'Kathmandu' }
  });
  console.log('regRes:', regRes);

  const ownerPhoneLogin = await request('POST', '/api/auth/login', {
    role: 'owner',
    id: '9841000000',
    password: 'owner123'
  });
  console.log('ownerPhoneLogin:', ownerPhoneLogin);

  const token = regRes.data?.token;
  const custAccessSettings = await request('PUT', '/api/settings', { settings: {} }, { Authorization: `Bearer ${token}` });
  console.log('custAccessSettings:', custAccessSettings);

  console.log('files in cwd:', fs.readdirSync(process.cwd()));
  if (fs.existsSync('data')) {
    console.log('files in data:', fs.readdirSync('data'));
  }
}

run();
