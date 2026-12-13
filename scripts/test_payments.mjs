// Online payments: signature checks, gateway answers, order rules, and the HTTP routes (with a fake gateway, never real money).
import crypto from 'node:crypto';
import { readPaymentsConfig, enabledMethods, canPay, esewaForm, parseEsewaReturn, esewaStatus, khaltiLookup, applyOutcome } from '../src/payments/core.ts';
import { registerPayments } from '../src/payments/routes.ts';
let p = 0, f = 0; const ok = (c, n) => { c ? p++ : (f++, console.log('FAIL', n)); };

// ── config ──
ok(readPaymentsConfig({}).mode === 'off' && enabledMethods(readPaymentsConfig({})).length === 0, 'off by default, no buttons');
ok(enabledMethods(readPaymentsConfig({ PAYMENTS_MODE: 'mock' })).join() === 'esewa,khalti', 'mock shows both');
{ const c = readPaymentsConfig({ PAYMENTS_MODE: 'live', ESEWA_PRODUCT_CODE: 'X', ESEWA_SECRET_KEY: 's', KHALTI_SECRET_KEY: 'k' });
  ok(c.esewa?.statusUrl === 'https://epay.esewa.com.np/api/epay/transaction/status/' && c.esewa?.formUrl === 'https://epay.esewa.com.np/api/epay/main/v2/form' && c.khalti?.baseUrl === 'https://khalti.com/api/v2', 'live addresses follow the published docs');
  const t = readPaymentsConfig({ PAYMENTS_MODE: 'live', PAYMENTS_SANDBOX: 'true', ESEWA_PRODUCT_CODE: 'EPAYTEST', ESEWA_SECRET_KEY: 's', KHALTI_SECRET_KEY: 'k' });
  ok(t.khalti?.baseUrl === 'https://dev.khalti.com/api/v2' && t.esewa?.formUrl.startsWith('https://rc-epay.esewa.com.np/'), 'sandbox addresses'); }
ok(enabledMethods(readPaymentsConfig({ PAYMENTS_MODE: 'live', KHALTI_SECRET_KEY: 'k' })).join() === 'khalti', 'live shows only methods that have keys');
ok(enabledMethods(readPaymentsConfig({ PAYMENTS_MODE: 'live' })).length === 0, 'live without keys shows nothing');
ok(readPaymentsConfig({ PAYMENTS_MODE: 'weird' }).mode === 'off', 'unknown mode = off');

// ── who can pay ──
ok(!canPay({ status: 'pending', totalPrice: 500 }).ok, 'pending order cannot be paid yet');
ok(canPay({ status: 'accepted', totalPrice: 500 }).ok && canPay({ status: 'out_for_delivery', totalPrice: 500 }).ok, 'accepted / out for delivery can be paid');
ok(!canPay({ status: 'rejected', totalPrice: 500 }).ok && !canPay({ status: 'cancelled', totalPrice: 500 }).ok && !canPay({ status: 'completed', totalPrice: 500 }).ok, 'rejected / cancelled / completed cannot');
ok(!canPay({ status: 'accepted', totalPrice: 500, payment: { status: 'paid' } }).ok, 'already paid cannot pay twice');
ok(!canPay({ status: 'accepted', totalPrice: 0 }).ok, 'zero amount cannot be paid');

// ── eSewa signature (own implementation of the published method: HMAC-SHA256, base64, name=value joined by commas) ──
const ecfg = { productCode: 'EPAYTEST', secret: 'test-secret', formUrl: 'https://x/form', statusUrl: 'https://x/status/' };
const form = esewaForm(ecfg, 999, 'NP7-abcd1234', 'https://s/ok', 'https://s/no');
const expectSig = crypto.createHmac('sha256', 'test-secret').update('total_amount=999,transaction_uuid=NP7-abcd1234,product_code=EPAYTEST').digest('base64');
ok(form.fields.signature === expectSig && form.fields.total_amount === '999' && form.fields.signed_field_names === 'total_amount,transaction_uuid,product_code', 'form is signed as eSewa documents');
const mkReturn = (over = {}, secret = 'test-secret') => {
  const pl = { transaction_code: 'T1', status: 'COMPLETE', total_amount: '999', transaction_uuid: 'NP7-abcd1234', product_code: 'EPAYTEST', signed_field_names: 'transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names', ...over };
  const names = pl.signed_field_names.split(',');
  pl.signature = crypto.createHmac('sha256', secret).update(names.map((n) => `${n}=${pl[n]}`).join(',')).digest('base64');
  return Buffer.from(JSON.stringify(pl)).toString('base64');
};
ok(parseEsewaReturn('test-secret', mkReturn()).ok, 'good eSewa return accepted');
ok(!parseEsewaReturn('other-secret', mkReturn()).ok, 'wrong secret refused');
{ const d = JSON.parse(Buffer.from(mkReturn(), 'base64').toString()); d.total_amount = '1'; ok(!parseEsewaReturn('test-secret', Buffer.from(JSON.stringify(d)).toString('base64')).ok, 'tampered amount refused'); }
ok(!parseEsewaReturn('test-secret', mkReturn({ signed_field_names: 'status,signed_field_names' })).ok, 'a signature that does not cover amount/uuid/product is refused');
ok(!parseEsewaReturn('test-secret', 'not base64 json').ok, 'garbage refused');

// ── gateway answers ──
const jf = (status, body) => async () => ({ ok: status < 300, status, json: async () => body });
ok((await esewaStatus(ecfg, jf(200, { status: 'COMPLETE', ref_id: 'R1', total_amount: 999 }), 999, 'x')).status === 'paid', 'eSewa COMPLETE = paid');
for (const st of ['PENDING', 'AMBIGUOUS', 'FULL_REFUND', 'PARTIAL_REFUND']) ok((await esewaStatus(ecfg, jf(200, { status: st }), 999, 'x')).status === 'pending', 'eSewa ' + st + ' is NOT paid');
ok((await esewaStatus(ecfg, jf(200, { status: 'CANCELED' }), 999, 'x')).status === 'failed', 'eSewa CANCELED = failed');
ok((await esewaStatus(ecfg, async () => { throw new Error('net'); }, 999, 'x')).status === 'pending', 'eSewa unreachable = still pending (never paid)');
const kcfg = { secret: 'ks', baseUrl: 'https://k/api/v2' };
ok((await khaltiLookup(kcfg, jf(200, { status: 'Completed', total_amount: 99900, transaction_id: 'K1' }), 'pidx')).amount === 999, 'Khalti paisa converted to rupees');
for (const st of ['Pending', 'Initiated', 'Partially Refunded', 'Whatever']) ok((await khaltiLookup(kcfg, jf(200, { status: st }), 'p')).status === 'pending', 'Khalti ' + st + ' is NOT paid');
for (const st of ['Expired', 'User canceled', 'Refunded']) ok((await khaltiLookup(kcfg, jf(200, { status: st }), 'p')).status === 'failed', 'Khalti ' + st + ' = failed');

// ── applying an answer ──
const now = '2026-11-14T00:00:00.000Z';
const base = { method: 'khalti', status: 'pending', amount: 999, ref: 'R', startedAt: now, updatedAt: now };
ok(applyOutcome(base, 999, { status: 'paid', amount: 999, providerRef: 'K1' }, now).status === 'paid', 'right amount → paid');
{ const r = applyOutcome(base, 999, { status: 'paid', amount: 1 }, now); ok(r.status === 'pending' && /Check by hand/.test(r.review), 'wrong amount is NEVER paid, flagged for the owner'); }
ok(applyOutcome({ ...base, status: 'paid' }, 999, { status: 'failed' }, now).status === 'paid', 'a paid order cannot be turned back by a later answer');

// ── HTTP routes (fake gateway) ──
// A tiny stand-in for Express (the real package cannot be installed in the test sandbox): it records the routes and
// calls the handlers with plain request/response objects. Only what the payments routes use is implemented.
const mkServer = async (env, orders, fetchFn) => {
  const routes = [];
  const app = { get: (path, h) => routes.push(['GET', path, h]), post: (path, h) => routes.push(['POST', path, h]) };
  let commits = 0;
  const sessions = { cust: { role: 'customer', customerNumber: 'C1' }, other: { role: 'customer', customerNumber: 'C2' }, owner: { role: 'owner' } };
  const api = registerPayments(app, { env, orders: () => orders, commit: () => { commits++; return true; }, fetchFn, autoRecheck: false, getSession: (req) => sessions[req.headers['x-who']] || null });
  const match = (method, path) => {
    for (const [m, pat, h] of routes) {
      if (m !== method) continue;
      const names = []; const re = new RegExp('^' + pat.replace(/:([A-Za-z]+)/g, (_x, n) => { names.push(n); return '([^/]+)'; }) + '$');
      const r = re.exec(path); if (r) return { h, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(r[i + 1])])) };
    }
    return null;
  };
  const call = async (method, full, who, body) => {
    const u = new URL('http://shop.test' + full); const hit = match(method, u.pathname);
    if (!hit) return { s: 404, j: null, loc: null, t: '' };
    const out = { s: 200, j: null, loc: null, t: '' };
    const req = { body: body || {}, query: Object.fromEntries(u.searchParams), params: hit.params, headers: who ? { 'x-who': who } : {}, protocol: 'https', get: () => 'shop.test' };
    const res = { setHeader() {}, status(c) { out.s = c; return this; }, json(x) { out.j = x; return this; }, type() { return this; }, send(x) { out.t = String(x); return this; }, end() { return this; }, redirect(c, l) { out.s = c; out.loc = l; return this; } };
    await hit.h(req, res); return out;
  };
  return { call, close() {}, commits: () => commits, api };
};
const order = (over = {}) => ({ id: 'o1', orderNumber: 7, customerNumber: 'C1', status: 'accepted', totalPrice: 999, ...over });

{ // off
  const orders = [order()]; const s = await mkServer({}, orders, null);
  ok((await s.call('GET', '/api/pay/config', 'cust')).j.methods.length === 0, 'off: no methods');
  ok((await s.call('POST', '/api/pay/start', 'cust', { orderId: 'o1', method: 'khalti' })).s === 400, 'off: cannot start');
  ok((await s.call('GET', '/api/pay/mock/x')).s === 404, 'off: test page does not exist'); s.close();
}
{ // mock end to end
  const orders = [order(), order({ id: 'o2', orderNumber: 8, status: 'pending' }), order({ id: 'o3', orderNumber: 9, customerNumber: 'C2' })];
  const s = await mkServer({ PAYMENTS_MODE: 'mock' }, orders, null);
  ok((await s.call('POST', '/api/pay/start', null, { orderId: 'o1', method: 'khalti' })).s === 401, 'must be signed in');
  ok((await s.call('POST', '/api/pay/start', 'owner', { orderId: 'o1', method: 'khalti' })).s === 401, 'only a customer pays');
  ok((await s.call('POST', '/api/pay/start', 'cust', { orderId: 'o3', method: 'khalti' })).s === 404, "cannot pay someone else's order");
  ok((await s.call('POST', '/api/pay/start', 'cust', { orderId: 'o2', method: 'khalti' })).s === 409, 'pending order: not yet');
  const st = await s.call('POST', '/api/pay/start', 'cust', { orderId: 'o1', method: 'khalti', amount: 1 }); // a phone-supplied amount is ignored
  ok(st.j?.ok && st.j.mode === 'mock' && orders[0].payment.amount === 999 && orders[0].payment.status === 'pending', 'start: server amount, status pending');
  const ref = orders[0].payment.ref;
  ok((await s.call('GET', '/api/pay/mock/' + ref)).t.includes('Rs. 999'), 'test page shows the amount');
  const fail = await s.call('POST', `/api/pay/mock/${ref}/fail`); ok(fail.loc.startsWith('/?pay=failed') && orders[0].payment.status === 'failed', 'test fail → failed');
  const again = await s.call('POST', '/api/pay/start', 'cust', { orderId: 'o1', method: 'esewa' }); ok(again.j?.ok, 'after a failed try the customer can try again');
  const ref2 = orders[0].payment.ref; ok(ref2 !== ref, 'a new attempt has a new reference');
  const pay = await s.call('POST', `/api/pay/mock/${ref2}/pay`); ok(pay.loc.startsWith('/?pay=ok') && orders[0].payment.status === 'paid' && orders[0].payment.mock === true, 'test pay → paid, marked as test');
  ok((await s.call('POST', '/api/pay/start', 'cust', { orderId: 'o1', method: 'khalti' })).s === 409, 'paid order cannot be paid twice');
  ok((await s.call('POST', `/api/pay/mock/${ref2}/fail`)).loc.startsWith('/?pay=ok') && orders[0].payment.status === 'paid', 'a late "fail" cannot undo a paid order');
  s.close();
}
{ // live khalti with fake gateway
  const orders = [order()]; const calls = []; let lookup = { status: 'Pending' };
  const fake = async (url, init) => { calls.push(url); if (url.endsWith('/epayment/initiate/')) { const b = JSON.parse(init.body); calls.push(b.amount); return { ok: true, status: 200, json: async () => ({ pidx: 'PX1', payment_url: 'https://pay.khalti/PX1' }) }; } return { ok: true, status: 200, json: async () => ({ ...lookup, total_amount: 99900, transaction_id: 'TX9' }) }; };
  const s = await mkServer({ PAYMENTS_MODE: 'live', KHALTI_SECRET_KEY: 'ks', APP_URL: 'https://shop.example' }, orders, fake);
  ok((await s.call('GET', '/api/pay/config', 'cust')).j.methods.join() === 'khalti', 'live: only khalti');
  const st = await s.call('POST', '/api/pay/start', 'cust', { orderId: 'o1', method: 'khalti' });
  ok(st.j?.url === 'https://pay.khalti/PX1' && calls.includes(99900), 'khalti started with the amount in paisa');
  const ref = orders[0].payment.ref;
  ok((await s.call('GET', `/api/pay/return/khalti?pidx=WRONG&purchase_order_id=${ref}`)).loc.startsWith('/?pay=failed') && orders[0].payment.status === 'pending', 'wrong pidx on return is refused');
  ok((await s.call('GET', `/api/pay/return/khalti?pidx=PX1&purchase_order_id=${ref}&status=Completed`)).loc.startsWith('/?pay=pending') && orders[0].payment.status === 'pending', 'URL says Completed but Khalti says Pending → NOT paid');
  lookup = { status: 'Completed' };
  ok((await s.call('GET', `/api/pay/return/khalti?pidx=PX1&purchase_order_id=${ref}`)).loc.startsWith('/?pay=ok') && orders[0].payment.status === 'paid' && orders[0].payment.providerRef === 'TX9', 'Khalti says Completed → paid, transaction id kept');
  s.close();
}
{ // live esewa with fake gateway
  const orders = [order()]; let status = { status: 'PENDING' };
  const fake = async () => ({ ok: true, status: 200, json: async () => status });
  const env = { PAYMENTS_MODE: 'live', ESEWA_PRODUCT_CODE: 'EPAYTEST', ESEWA_SECRET_KEY: 'test-secret', PAYMENTS_SANDBOX: 'true', APP_URL: 'https://shop.example' };
  const s = await mkServer(env, orders, fake);
  const st = await s.call('POST', '/api/pay/start', 'cust', { orderId: 'o1', method: 'esewa' });
  ok(st.j?.form?.fields?.signature && st.j.form.fields.total_amount === '999' && /rc-epay/.test(st.j.form.action), 'esewa form is signed with the server amount (sandbox host)');
  const ref = orders[0].payment.ref;
  const data = (over) => encodeURIComponent(mkReturn({ transaction_uuid: ref, ...over }));
  ok((await s.call('GET', `/api/pay/return/esewa?data=${encodeURIComponent(mkReturn({ transaction_uuid: ref }, 'wrong'))}`)).loc.startsWith('/?pay=failed') && orders[0].payment.status === 'pending', 'forged return refused');
  ok((await s.call('GET', `/api/pay/return/esewa?data=${data({})}`)).loc.startsWith('/?pay=pending') && orders[0].payment.status === 'pending', 'signed COMPLETE but eSewa status check says PENDING → not paid');
  const cheap = await s.call('GET', `/api/pay/return/esewa?data=${data({ total_amount: '1' })}`); ok(cheap.loc.startsWith('/?pay=pending') && orders[0].payment.status === 'pending' && /by hand/.test(orders[0].payment.review || ''), 'wrong amount: never paid, flagged');
  status = { status: 'COMPLETE', ref_id: 'R5', total_amount: 999 };
  ok((await s.call('GET', `/api/pay/return/esewa?data=${data({})}`)).loc.startsWith('/?pay=ok') && orders[0].payment.status === 'paid', 'signature OK + status check COMPLETE → paid');
  const v = await s.call('POST', '/api/pay/verify', 'other', { orderId: 'o1' }); ok(v.s === 404, "another customer cannot check someone's order");
  ok((await s.call('POST', '/api/pay/verify', 'owner', { orderId: 'o1' })).j?.payment?.status === 'paid', 'staff can check');
  s.close();
}
{ // go-live status + background re-check
  const orders = [order()];
  let s = await mkServer({ PAYMENTS_MODE: 'live', KHALTI_SECRET_KEY: 'super-secret', ESEWA_PRODUCT_CODE: 'EPAYTEST', ESEWA_SECRET_KEY: 'esecret', PAYMENTS_SANDBOX: 'true', APP_URL: 'http://shop.example' }, orders, null);
  ok((await s.call('GET', '/api/pay/status', 'cust')).s === 401 && (await s.call('GET', '/api/pay/status')).s === 401, 'go-live status: owner only');
  const st = await s.call('GET', '/api/pay/status', 'owner');
  ok(st.j.ok && !JSON.stringify(st.j).includes('super-secret') && !JSON.stringify(st.j).includes('esecret'), 'go-live status never shows a key');
  ok(st.j.warnings.length === 2 && /Sandbox is ON/.test(st.j.warnings.join()) && /APP_URL/.test(st.j.warnings.join()), 'warns: sandbox on + http address');
  s = await mkServer({ PAYMENTS_MODE: 'live', KHALTI_SECRET_KEY: 'k', APP_URL: 'https://shop.example' }, orders, null);
  ok((await s.call('GET', '/api/pay/status', 'owner')).j.warnings.length === 0, 'a clean live setup has no warnings');
  s = await mkServer({ PAYMENTS_MODE: 'mock', NODE_ENV: 'production' }, orders, null);
  ok(/Test mode is ON/.test((await s.call('GET', '/api/pay/status', 'owner')).j.warnings.join()), 'warns when the test page is on in production');
  // re-check of unfinished payments
  const old = new Date(Date.now() - 10 * 60_000).toISOString(), fresh = new Date().toISOString(), ancient = new Date(Date.now() - 30 * 3600_000).toISOString();
  const mkp = (id, startedAt, extra = {}) => order({ id, payment: { method: 'khalti', status: 'pending', amount: 999, ref: 'R' + id, pidx: 'P' + id, startedAt, updatedAt: startedAt, ...extra } });
  const list = [mkp('a', old), mkp('b', fresh), mkp('c', ancient), mkp('d', old, { mock: true })];
  const asked = []; const fake = async (url, init) => { asked.push(JSON.parse(init.body).pidx); return { ok: true, status: 200, json: async () => ({ status: 'Completed', total_amount: 99900, transaction_id: 'TX' }) }; };
  s = await mkServer({ PAYMENTS_MODE: 'live', KHALTI_SECRET_KEY: 'k' }, list, fake);
  const n = await s.api.recheckPending();
  ok(n === 1 && asked.join() === 'Pa' && list[0].payment.status === 'paid' && list[1].payment.status === 'pending' && list[2].payment.status === 'pending' && list[3].payment.status === 'pending', 're-check asks only about payments started 1 min to 24 h ago, never test ones');
  s = await mkServer({ PAYMENTS_MODE: 'mock' }, [mkp('e', old)], fake); ok((await s.api.recheckPending()) === 0, 'mock mode never calls a gateway');
}
console.log(`${p} passed, ${f} failed`); process.exit(f ? 1 : 0);
