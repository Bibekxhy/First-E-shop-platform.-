// The answer to "place my order" waits for the cloud copy, but never longer than a few seconds, and never for anything else.
import { createOrderCloudHold } from '../src/server/orderCloudHold.ts';
let f = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) f++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// a fake response: json() records what was sent and when
const mkRes = () => { const r = { sent: [], at: [], json(b) { r.sent.push(b); r.at.push(Date.now()); return r; }, status() { return r; } }; return r; };
const run = async ({ orders, handler, pushNow, waitMs = 300, logs = [] }) => {
  const mw = createOrderCloudHold({ getOrders: () => orders, getVersion: () => orders.ov || 0, pushNow, waitMs, log: (m) => logs.push(m) });
  const res = mkRes(); const t0 = Date.now();
  mw({}, res, () => handler(orders, res));
  return { res, t0, logs };
};
const addOrder = (orders, res) => { orders.push({ id: 'o' + orders.length }); res.json({ ok: true }); };

{ // a new order: the answer waits for the cloud write
  let pushed = 0; const o = [{ id: 'old' }];
  const { res, t0 } = await run({ orders: o, handler: addOrder, pushNow: async () => { pushed++; await sleep(80); return { ok: true }; } });
  ok(res.sent.length === 0, 'a new order: the answer is held while the cloud write runs');
  await sleep(150);
  ok(pushed === 1 && res.sent.length === 1 && res.sent[0].ok === true, 'a new order: the answer goes out once the cloud has it');
  ok(res.at[0] - t0 >= 70, 'a new order: it really waited for the cloud');
}
{ // the cloud is slow: do not keep the customer waiting
  const { res, t0, logs } = await run({ orders: [], handler: addOrder, waitMs: 150, pushNow: () => new Promise(() => {}) });
  await sleep(300);
  ok(res.sent.length === 1 && res.at[0] - t0 < 280 && res.at[0] - t0 >= 140, 'cloud too slow: the answer goes out after the time limit');
  ok(logs.length === 1 && /not confirmed/.test(logs[0]), 'cloud too slow: it is written to the log');
}
{ // the cloud write fails or throws
  for (const [label, pushNow] of [['fails', async () => ({ ok: false, note: 'sync failed' })], ['rejects', async () => { throw new Error('boom'); }], ['throws at once', () => { throw new Error('boom'); }]]) {
    const { res, logs } = await run({ orders: [], handler: addOrder, pushNow });
    await sleep(40);
    ok(res.sent.length === 1 && res.sent[0].ok === true, `cloud write ${label}: the customer still gets the answer, once`);
    ok(logs.length === 1, `cloud write ${label}: it is logged`);
  }
}
{ // no cloud copy configured: no wait, no log noise
  const { res, logs } = await run({ orders: [], handler: addOrder, pushNow: async () => ({ ok: false, note: 'no cloud copy' }) });
  await sleep(20);
  ok(res.sent.length === 1 && logs.length === 0, 'no cloud copy set up: answer goes out at once, nothing logged');
}
{ // a status change (accept, deliver, cancel) bumps the orders version: held for the cloud too
  let pushed = 0; const o = [{ id: 'a' }]; o.ov = 5;
  const { res } = await run({ orders: o, handler: (orders, rs) => { orders.ov++; rs.json({ ok: true }); }, pushNow: async () => { pushed++; await sleep(60); return { ok: true }; } });
  ok(res.sent.length === 0, 'an order is accepted/delivered: the answer is held while the cloud write runs');
  await sleep(120);
  ok(pushed === 1 && res.sent.length === 1, 'an order is accepted/delivered: the answer goes out once the cloud has it');
}
{ // nothing changed: a refusal, a no-op
  let pushed = 0; const pushNow = async () => { pushed++; return { ok: true }; };
  let r = await run({ orders: [{ id: 'a' }], handler: (o, res) => res.json({ ok: true }), pushNow });
  ok(r.res.sent.length === 1 && pushed === 0, 'nothing changed: answered at once, no cloud wait');
  r = await run({ orders: [{ id: 'a' }], handler: (o, res) => res.json({ ok: false, error: 'no' }), pushNow });
  ok(r.res.sent.length === 1 && pushed === 0, 'a refusal: answered at once');
  r = await run({ orders: [{ id: 'a' }], handler: (o, res) => { o.push({ id: 'zzz' }); res.json({ ok: false, error: 'rolled back' }); }, pushNow });
  ok(r.res.sent.length === 1 && pushed === 0, 'an answer that is not ok is never held');
}
{ // waitMs 0 switches the wait off
  let pushed = 0;
  const { res } = await run({ orders: [], handler: addOrder, waitMs: 0, pushNow: async () => { pushed++; return { ok: true }; } });
  ok(res.sent.length === 1 && pushed === 0, 'wait set to 0: switched off, answered at once');
}
{ // a second json() call is not held or doubled
  const o = [];
  const { res } = await run({ orders: o, handler: (orders, rs) => { orders.push({ id: 'n' }); rs.json({ ok: true }); rs.json({ ok: true, again: 1 }); }, pushNow: async () => ({ ok: true }) });
  await sleep(30);
  ok(res.sent.length === 2, 'the first answer is held; a later one passes straight through (no loop, no loss)');
}
{ // authoritative transactional DB (Supabase) skips O(N) scan and redundant mirror hold
  let pushed = 0; let scans = 0;
  const o = [{ id: 'a' }];
  const mw = createOrderCloudHold({
    getOrders: () => { scans++; return o; },
    getVersion: () => 0,
    isAlreadyDurable: () => true,
    pushNow: async () => { pushed++; return { ok: true }; },
    waitMs: 4000
  });
  const res = mkRes();
  mw({}, res, () => { o.push({ id: 'b' }); res.json({ ok: true }); });
  ok(res.sent.length === 1 && pushed === 0 && scans === 0, 'isAlreadyDurable: skips O(N) orders scan and redundant mirror hold');
}
{ // per-response res.locals.cloudCommitted bypasses mirror hold immediately
  let pushed = 0;
  const o = [{ id: 'a' }];
  const mw = createOrderCloudHold({
    getOrders: () => o,
    getVersion: () => 0,
    pushNow: async () => { pushed++; return { ok: true }; },
    waitMs: 4000
  });
  const res = Object.assign(mkRes(), { locals: {} });
  mw({}, res, () => { o.push({ id: 'c' }); res.locals.cloudCommitted = true; res.json({ ok: true }); });
  ok(res.sent.length === 1 && pushed === 0, 'res.locals.cloudCommitted: answered immediately without redundant mirror wait');
}
console.log(f ? 'FAILED' : 'all passed'); process.exit(f ? 1 : 0);
