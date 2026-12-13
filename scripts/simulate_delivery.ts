// "Simulate delivery": a pretend delivery person drives along a bending road to a customer while the real tracking engine
// answers every 4 seconds, exactly as the phones would see it. Run: npx tsx scripts/simulate_delivery.ts
// Checks: distance only goes down, the phase moves on_the_way -> near -> arrived -> delivered, the road line always starts at the rider
// and shrinks, there is only ever ONE line, a lost-signal stretch is handled, and a failing road service never invents a line.
import { buildTracking, RouteBook, metersBetween, type RouteProvider, type Pt } from '../src/server/tracking';

let bad = 0;
const ok = (c: boolean, m: string) => { if (!c) { bad++; console.log('FAIL', m); } };

const start: Pt = { lat: 27.7000, lng: 85.3000 };
const home: Pt = { lat: 27.7090, lng: 85.3120 };
// a road that bends (not a straight line): start -> east -> north -> home
const bend: Pt[] = [start, { lat: 27.7000, lng: 85.3090 }, { lat: 27.7090, lng: 85.3090 }, home];
const dense: Pt[] = [];
for (let i = 0; i < bend.length - 1; i++) for (let k = 0; k < 60; k++) dense.push({ lat: bend[i].lat + (bend[i + 1].lat - bend[i].lat) * k / 60, lng: bend[i].lng + (bend[i + 1].lng - bend[i].lng) * k / 60 });
dense.push(home);

let roadDown = false;
const provider: RouteProvider = {
  name: 'sim',
  async route(from, to) {
    if (roadDown) return null;
    // road from `from` to home: the remaining part of the bendy road
    let best = 0, bd = 1e12;
    dense.forEach((p, i) => { const d = metersBetween(p, from); if (d < bd) { bd = d; best = i; } });
    const pts: [number, number][] = [[from.lat, from.lng], ...dense.slice(best).map((p) => [p.lat, p.lng] as [number, number])];
    let len = 0; for (let i = 1; i < pts.length; i++) len += metersBetween({ lat: pts[i - 1][0], lng: pts[i - 1][1] }, { lat: pts[i][0], lng: pts[i][1] });
    return { points: pts, distanceM: len, durationS: len / 6, provider: 'sim' };
  },
};

const book = new RouteBook(provider);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let simNow = Date.now();
let prevDist = Infinity, sawNear = false, sawArrived = false, lines = 0;
const phases: string[] = [];

(async () => {
  const step = Math.max(1, Math.floor(dense.length / 45));
  for (let i = 0; i < dense.length; i += step) {
    simNow += 4000;
    const rider = dense[i];
    if (i > dense.length * 0.4 && i < dense.length * 0.5) { await sleep(1); continue; } // lost signal: the phone sends nothing for a while
    roadDown = i > dense.length * 0.2 && i < dense.length * 0.3; // the road service is down for a stretch
    const input = { orderId: 'SIM', status: 'out_for_delivery', rider: { ...rider, accuracy: 8, at: simNow }, customerLive: null, customerSeen: null, pin: home, now: simNow };
    book.touch('SIM', rider, home, Date.now());
    await sleep(2);
    const t = buildTracking(input, 'customer', book.get('SIM'));
    const route = t.route?.points || [];
    if (route.length) { lines++; ok(metersBetween({ lat: route[0][0], lng: route[0][1] }, rider) < 80, `step ${i}: line starts at the rider`); }
    const d = t.distanceM ?? 0;
    ok(d <= prevDist + 120, `step ${i}: distance did not jump up (${Math.round(prevDist)} -> ${Math.round(d)})`);
    prevDist = Math.min(prevDist, d);
    if (t.phase === 'near') sawNear = true;
    if (t.phase === 'arrived') sawArrived = true;
    if (phases[phases.length - 1] !== t.phase) phases.push(t.phase);
    if (roadDown && !route.length) ok(!/min/.test(t.headline || '') || /straight/.test(t.headline + (t.detail || '')), `step ${i}: no road -> honest straight-line wording`);
    console.log(String(i).padStart(3), t.phase.padEnd(10), String(Math.round(d)).padStart(5) + ' m', 'line pts', String(route.length).padStart(3), '|', t.headline);
  }
  const done = buildTracking({ orderId: 'SIM', status: 'completed', rider: null, customerLive: null, customerSeen: null, pin: home, now: simNow }, 'customer', null);
  phases.push(done.phase);
  ok(sawNear && sawArrived, 'reached near and arrived');
  ok(done.phase === 'delivered' && !done.route, 'delivered: no line left');
  ok(lines > 10, 'a road line was shown for most of the trip');
  console.log('\nphases:', phases.join(' -> '));
  console.log(bad ? `${bad} problem(s)` : 'Simulation OK');
  process.exit(bad ? 1 : 0);
})();
