// "Write it to the cloud right now" must not report success for data that a running pass did not include.
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { createMirror } from '../src/ops/durable/mirror.ts';
let f = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) f++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = () => ({ gv: 1, sv: 1, ov: 1, customers: [{ customerNumber: 'C1', name: 'A', phone: '9800000001' }], orders: [{ id: 'O1', customerNumber: 'C1', status: 'pending', items: [], totalPrice: 1 }], groups: [{ id: 'g1', name: 'G', items: [] }], settings: { shopName: 'X' } });

{ // a slow background pass is running; a new order arrives; the forced write must really write it
  const store = new MemoryDurableStore();
  const realPut = store.putDocs.bind(store);
  let slow = true;
  store.putDocs = async (docs) => { if (slow) await sleep(150); return realPut(docs); };
  const m = createMirror({ store });
  const st = state();
  const background = m.sync(st);              // the normal 3-second sync, already running
  await sleep(20);
  st.orders.push({ id: 'O2', customerNumber: 'C1', status: 'pending', items: [], totalPrice: 2 }); st.ov++;
  const t0 = Date.now();
  const forced = await m.sync(st, true);      // "right now" for the new order
  ok(forced.ok === true, 'the forced write reports success');
  ok(store.docs.has('orders/O2'), 'and the new order really is in the cloud copy when it says so');
  ok(Date.now() - t0 >= 100, 'it waited for the running pass instead of skipping');
  await background;
  slow = false;
}
{ // nothing running: forced write works as before
  const store = new MemoryDurableStore(); const m = createMirror({ store }); const st = state();
  const r = await m.sync(st, true);
  ok(r.ok && store.docs.has('orders/O1'), 'nothing running: the forced write just writes');
}
{ // the running pass fails: the forced write tries on its own and reports its own result
  const store = new MemoryDurableStore(); const m = createMirror({ store }); const st = state();
  store.failNext = 1;
  const background = m.sync(st); await sleep(5);
  const forced = await m.sync(st, true);
  await background;
  ok(forced.ok === true && store.docs.has('orders/O1'), 'the running pass failed: the forced write writes anyway');
}
{ // a normal (not forced) request during a running pass still returns at once, as before
  const store = new MemoryDurableStore(); const realPut = store.putDocs.bind(store); store.putDocs = async (d) => { await sleep(100); return realPut(d); };
  const m = createMirror({ store }); const st = state();
  const background = m.sync(st); await sleep(10);
  const t0 = Date.now(); const second = await m.sync(st);
  ok(second.ok && Date.now() - t0 < 50, 'a normal request during a pass is not made to wait');
  await background;
}
console.log(f ? 'FAILED' : 'all passed'); process.exit(f ? 1 : 0);
