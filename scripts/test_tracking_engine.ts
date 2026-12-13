// Tests for the delivery tracking engine (no server, no network): npx tsx scripts/test_tracking_engine.ts
import { buildTracking, RouteBook, simplify, trimRoute, pickCustomer, metersBetween, providerFromEnv, orsProvider, osrmProvider, chainProvider, type RouteProvider, type TrackInput } from '../src/server/tracking';

let fails = 0, n = 0;
const ok = (c: any, m: string) => { n++; if (!c) { fails++; console.log('FAIL', m); } };
const NOW = 1_700_000_000_000;
const A = { lat: 26.6600, lng: 87.2800 }; // driver
const B = { lat: 26.6700, lng: 87.2800 }; // customer, about 1.1 km north
const base = (o: Partial<TrackInput> = {}): TrackInput => ({ orderId: 'o1', status: 'out_for_delivery', rider: { ...A, accuracy: 8, at: NOW - 3000 }, customerLive: { ...B, accuracy: 10, at: NOW - 5000 }, customerSeen: null, pin: null, now: NOW, ...o });
const road = (pts: [number, number][], distanceM: number, durationS: number) => ({ result: { points: pts, distanceM, durationS, provider: 'test' }, at: NOW - 10000 });
const line: [number, number][] = [[26.66, 87.28], [26.663, 87.2805], [26.666, 87.2802], [26.67, 87.28]];

// phases
ok(buildTracking(base({ status: 'pending' }), 'customer', null).phase === 'preparing', 'pending is preparing');
ok(buildTracking(base({ status: 'completed' }), 'customer', null).phase === 'delivered', 'completed is delivered');
ok(buildTracking(base({ status: 'cancelled' }), 'driver', null).phase === 'stopped', 'cancelled is stopped');
ok(buildTracking(base({ rider: null }), 'customer', null).phase === 'rider_not_sharing', 'no rider position');
ok(buildTracking(base({ rider: { ...A, at: NOW - 5 * 60000 } }), 'customer', null).phase === 'rider_not_sharing', 'old rider position is not live');
ok(/Last seen/.test(buildTracking(base({ rider: { ...A, at: NOW - 5 * 60000 } }), 'customer', null).detail), 'old position says last seen');

// no road: straight line, labelled
const s = buildTracking(base(), 'customer', null);
ok(s.phase === 'on_the_way' && s.distanceKind === 'straight' && s.route === null, 'no road: straight distance and NO route line');
ok(s.distanceM! > 1000 && s.distanceM! < 1200, 'straight distance about 1.1 km');
ok(/straight line/.test(s.headline), 'straight distance is labelled');

// with a road
const r = buildTracking(base(), 'customer', road(line, 1500, 300));
ok(r.distanceKind === 'road' && r.route && r.route.points.length >= 2, 'road: route present');
ok(r.route!.points[0][0] === 26.66 && r.route!.points[0][1] === 87.28, 'the line starts AT the driver');
ok(r.distanceM! >= 1100 && r.distanceM! <= 1500, 'road distance is the road, not shorter than the straight line');
ok(r.etaMinutes === 5 || r.etaMinutes === 4, 'eta from the road time');
ok(/away/.test(r.headline) && /Updated/.test(r.detail), 'customer words');
// the line shortens as the driver moves
const moved = buildTracking(base({ rider: { lat: 26.666, lng: 87.2802, accuracy: 5, at: NOW - 1000 } }), 'customer', road(line, 1500, 300));
ok(moved.route!.points.length < r.route!.points.length, 'line shortens as the driver moves');
ok(moved.distanceM! < r.distanceM!, 'distance shrinks');

// near / arrived
const near = buildTracking(base({ rider: { lat: 26.667, lng: 87.28, at: NOW - 1000 } }), 'customer', null);
ok(near.phase === 'near', 'within 500 m is near: ' + near.phase);
ok(/Almost here/.test(near.headline), 'near words');
const arrived = buildTracking(base({ rider: { lat: 26.67, lng: 87.28, at: NOW - 1000 } }), 'customer', road(line, 1500, 300));
ok(arrived.phase === 'arrived' && arrived.route === null, 'arrived: no line any more');
ok(/arrived/.test(arrived.headline), 'arrived words');

// same numbers for every audience
const c = buildTracking(base(), 'customer', road(line, 1500, 300)), d = buildTracking(base(), 'driver', road(line, 1500, 300)), m = buildTracking(base(), 'manager', road(line, 1500, 300));
ok(c.distanceM === d.distanceM && d.distanceM === m.distanceM && c.etaMinutes === d.etaMinutes, 'customer, driver and manager get the same distance and time');
ok(/Customer is sharing live/.test(d.detail), 'driver sees live source');

// customer place choice
ok(pickCustomer(base(), NOW)!.source === 'live', 'fresh live wins');
ok(pickCustomer(base({ customerLive: { ...B, at: NOW - 10 * 60000 }, pin: { lat: 1, lng: 1 } }), NOW)!.source === 'last_seen', 'stale live becomes last seen');
ok(pickCustomer(base({ customerLive: null, customerSeen: { ...B, at: NOW - 60000 }, pin: { lat: 1, lng: 1 } }), NOW)!.source === 'last_seen', 'seen beats pin');
ok(pickCustomer(base({ customerLive: null, pin: { lat: 26.5, lng: 87.1 } }), NOW)!.source === 'pinned', 'pin last');
ok(pickCustomer(base({ customerLive: null }), NOW) === null, 'no place at all');
const noPlace = buildTracking(base({ customerLive: null }), 'driver', null);
ok(noPlace.distanceM === null && /Call them/.test(noPlace.detail), 'driver told to call when no place is known');
const pinned = buildTracking(base({ customerLive: null, pin: B }), 'driver', null);
ok(/pinned/.test(pinned.detail) && /share live/.test(pinned.detail), 'driver told it is only the pin');
ok(buildTracking(base({ rider: { lat: NaN, lng: 1, at: NOW } as any }), 'customer', null).phase === 'rider_not_sharing', 'garbage rider position is ignored');

// simplify / trim
const dense: [number, number][] = Array.from({ length: 2000 }, (_, i) => [26.66 + i * 0.000005, 87.28 + Math.sin(i / 50) * 0.0002]);
const sp = simplify(dense);
ok(sp.length <= 220 && sp.length >= 2 && sp[0][0] === 26.66, 'simplify caps points: ' + sp.length);
ok(trimRoute(line, { lat: 26.666, lng: 87.2802 }).length === 2, 'trim keeps only what is ahead (+ the driver)');

// RouteBook
(async () => {
  let calls = 0;
  const fake: RouteProvider = { name: 'fake', async route() { calls++; return { points: line, distanceM: 1500, durationS: 300, provider: 'fake' }; } };
  const book = new RouteBook(fake);
  ok(book.touch('o1', A, B, NOW) === true, 'first touch asks');
  ok(book.touch('o1', A, B, NOW) === false, 'second touch while busy does not ask again');
  await new Promise((r) => setTimeout(r, 20));
  ok(calls === 1 && book.get('o1')?.result.provider === 'fake', 'road stored');
  const t0 = Date.now();
  ok(book.touch('o1', A, B, t0 + 5000) === false, 'no ask when the driver has not moved');
  ok(book.touch('o1', { lat: A.lat + 0.0002, lng: A.lng }, B, t0 + 5000) === false, 'no ask when moved only 20 m');
  ok(book.touch('o1', { lat: A.lat + 0.001, lng: A.lng }, B, t0 + 5000) === true, 'ask when moved 110 m');
  await new Promise((r) => setTimeout(r, 20));
  ok(book.touch('o1', { lat: A.lat + 0.001, lng: A.lng }, { lat: B.lat + 0.001, lng: B.lng }, t0 + 6000) === true, 'ask when the customer moved 110 m');
  await new Promise((r) => setTimeout(r, 20));
  // failures back off
  const bad: RouteProvider = { name: 'bad', async route() { throw new Error('down'); } };
  const b2 = new RouteBook(bad);
  ok(b2.touch('x', A, B, NOW) === true, 'asks once');
  await new Promise((r) => setTimeout(r, 20));
  ok(b2.touch('x', A, B, Date.now()) === false, 'does not hammer a failing service');
  ok(b2.get('x') === null, 'no fake road on failure');
  // providers parse real shapes
  const orsFetch: any = async () => ({ ok: true, status: 200, json: async () => ({ features: [{ geometry: { coordinates: [[87.28, 26.66], [87.2805, 26.663], [87.28, 26.67]] }, properties: { summary: { distance: 1400, duration: 280 } } }] }) });
  const ro = await orsProvider('k', orsFetch).route(A, B);
  ok(ro && ro.points[0][0] === 26.66 && ro.distanceM === 1400, 'ORS answer parsed (lng,lat flipped to lat,lng)');
  const osrmFetch: any = async () => ({ ok: true, status: 200, json: async () => ({ routes: [{ distance: 1300, duration: 250, geometry: { coordinates: [[87.28, 26.66], [87.28, 26.67]] } }] }) });
  const rs = await osrmProvider(osrmFetch).route(A, B);
  ok(rs && rs.durationS === 250, 'OSRM answer parsed');
  const failFetch: any = async () => ({ ok: false, status: 403, json: async () => ({}) });
  const chain = chainProvider([orsProvider('k', failFetch), osrmProvider(osrmFetch)]);
  ok((await chain.route(A, B))?.provider === 'osrm-demo', 'chain falls back to the next service');
  ok((await providerFromEnv({ ROUTING_OSRM_DEMO: '0' }, failFetch).route(A, B)) === null, 'no service configured gives no road');
  ok(metersBetween(A, B) > 1100 && metersBetween(A, B) < 1120, 'distance maths');
  console.log(fails ? `${fails} of ${n} FAILED` : `all ${n} checks passed`);
  process.exit(fails ? 1 : 0);
})();
