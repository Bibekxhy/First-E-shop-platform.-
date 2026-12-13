// The delivery tracking engine: ONE answer per order for the customer, the driver and the manager.
// Pure logic with no dependency on Express, so it can be tested on its own (scripts/test_tracking_engine.ts).
//
// - which place counts as "the customer" (live, last shared, or the pinned spot), and how fresh the driver's position is
// - one phase for the delivery (preparing, on the way, near, arrived, ...)
// - ONE road route from the driver to the customer, asked from a routing service by the server (never by every phone),
//   re-asked only when the driver has moved or the answer is old, and shared with everybody
// - the same distance and time for everybody, with plain words for each audience

export type Pt = { lat: number; lng: number };
export type Audience = 'customer' | 'driver' | 'manager';
export type Phase = 'preparing' | 'rider_not_sharing' | 'on_the_way' | 'near' | 'arrived' | 'delivered' | 'stopped';
export type CustomerSource = 'live' | 'last_seen' | 'pinned';

export const NEAR_M = 500; // "almost here"
export const ARRIVED_M = 40; // "arrived"
export const RIDER_FRESH_MS = 2 * 60 * 1000; // a driver position older than this is not "live"
export const CUSTOMER_LIVE_FRESH_MS = 2 * 60 * 1000;
export const ROUTE_REFRESH_MOVE_M = 50; // ask for a new road when the driver moved this far...
export const ROUTE_REFRESH_AGE_MS = 30 * 1000; // ...or when the road is this old (and the driver moved a little)
export const ROUTE_DEST_MOVE_M = 30; // or when the customer's place moved this far
export const ROUTE_FAIL_BACKOFF_MS = 20 * 1000;
export const CITY_SPEED_KMH = 20; // only for the straight-line guess when no road is known

export function metersBetween(a: Pt, b: Pt): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
export const isPt = (p: any): p is Pt => !!p && finite(p.lat) && finite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

// ---------------------------------------------------------------- the road

export type RouteResult = { points: [number, number][]; distanceM: number; durationS: number; provider: string };
export interface RouteProvider {
  name: string;
  route(from: Pt, to: Pt): Promise<RouteResult | null>;
}

/** Thin out a line (Douglas-Peucker) so the phones get a few hundred points, not thousands. */
export function simplify(points: [number, number][], toleranceM = 4, maxPoints = 220): [number, number][] {
  if (points.length <= 2) return points;
  const toXY = (p: [number, number]) => ({ x: p[1] * 111320 * Math.cos((p[0] * Math.PI) / 180), y: p[0] * 110540 });
  const xy = points.map(toXY);
  const keep = new Array(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const dist = (i: number, a: number, b: number) => {
    const A = xy[a], B = xy[b], P = xy[i];
    const dx = B.x - A.x, dy = B.y - A.y;
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / len));
    return Math.hypot(P.x - (A.x + t * dx), P.y - (A.y + t * dy));
  };
  const run = (tol: number) => {
    keep.fill(false); keep[0] = keep[points.length - 1] = true;
    const stack: [number, number][] = [[0, points.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop()!;
      let worst = -1, at = -1;
      for (let i = a + 1; i < b; i++) { const d = dist(i, a, b); if (d > worst) { worst = d; at = i; } }
      if (worst > tol && at > 0) { keep[at] = true; stack.push([a, at], [at, b]); }
    }
    return points.filter((_, i) => keep[i]);
  };
  let tol = toleranceM;
  let out = run(tol);
  while (out.length > maxPoints && tol < 500) { tol *= 1.6; out = run(tol); }
  return out.map((p) => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5] as [number, number]);
}

/** The part of the road still ahead of the driver, starting AT the driver, so the phones draw one line that shortens as the driver moves. */
export function trimRoute(points: [number, number][], rider: Pt): [number, number][] {
  if (points.length < 2) return points;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < points.length; i++) {
    const d = metersBetween(rider, { lat: points[i][0], lng: points[i][1] });
    if (d < bestD) { bestD = d; best = i; }
  }
  const ahead = points.slice(Math.min(points.length - 1, best + 1));
  return [[Math.round(rider.lat * 1e5) / 1e5, Math.round(rider.lng * 1e5) / 1e5], ...ahead];
}

export type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('routing timed out')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/** OpenRouteService (free key, hosted routing built for apps). */
export function orsProvider(key: string, fetchImpl: FetchLike): RouteProvider {
  return {
    name: 'openrouteservice',
    async route(from, to) {
      const r = await withTimeout(fetchImpl('https://api.openrouteservice.org/v2/directions/driving-car/geojson', {
        method: 'POST',
        headers: { Authorization: key, 'Content-Type': 'application/json', Accept: 'application/geo+json' },
        body: JSON.stringify({ coordinates: [[from.lng, from.lat], [to.lng, to.lat]] }),
      }), 8000);
      if (!r.ok) return null;
      const j = await r.json();
      const f = j?.features?.[0];
      const coords: any[] = f?.geometry?.coordinates;
      const sum = f?.properties?.summary;
      if (!Array.isArray(coords) || coords.length < 2 || !finite(sum?.distance) || !finite(sum?.duration)) return null;
      return { points: simplify(coords.map((c) => [c[1], c[0]] as [number, number])), distanceM: sum.distance, durationS: sum.duration, provider: 'openrouteservice' };
    },
  };
}

/** The public OSRM demo server: fine as a last resort, not meant for heavy use. */
export function osrmProvider(fetchImpl: FetchLike, base = 'https://router.project-osrm.org'): RouteProvider {
  return {
    name: 'osrm-demo',
    async route(from, to) {
      const r = await withTimeout(fetchImpl(`${base}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`, { headers: { Accept: 'application/json', 'User-Agent': 'ShopTracking/1.0' } }), 8000);
      if (!r.ok) return null;
      const j = await r.json();
      const rt = j?.routes?.[0];
      const coords: any[] = rt?.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2 || !finite(rt?.distance) || !finite(rt?.duration)) return null;
      return { points: simplify(coords.map((c) => [c[1], c[0]] as [number, number])), distanceM: rt.distance, durationS: rt.duration, provider: 'osrm-demo' };
    },
  };
}

/** Tries each provider in order; the first real answer wins. */
export function chainProvider(list: RouteProvider[]): RouteProvider {
  return {
    name: list.map((p) => p.name).join('>'),
    async route(from, to) {
      for (const p of list) { try { const r = await p.route(from, to); if (r) return r; } catch { /* try the next one */ } }
      return null;
    },
  };
}

/** Picks the routing services from the environment: ORS_API_KEY first (recommended), the public OSRM demo as a fallback. */
export function providerFromEnv(env: Record<string, string | undefined>, fetchImpl: FetchLike): RouteProvider {
  const list: RouteProvider[] = [];
  const key = String(env.ORS_API_KEY || '').trim();
  if (key) list.push(orsProvider(key, fetchImpl));
  if (String(env.ROUTING_OSRM_DEMO ?? '1') !== '0') list.push(osrmProvider(fetchImpl));
  return chainProvider(list);
}

type RouteEntry = { from: Pt; to: Pt; at: number; result: RouteResult | null; busy: boolean; failedAt: number; asked: number };

/** Remembers one road per order and decides when it is worth asking again. Fire-and-forget: reading never waits for the network. */
export class RouteBook {
  private entries = new Map<string, RouteEntry>();
  private inflight = 0;
  constructor(private provider: RouteProvider, private maxParallel = 4) {}

  get(orderId: string): { result: RouteResult; at: number } | null {
    const e = this.entries.get(orderId);
    return e?.result ? { result: e.result, at: e.at } : null;
  }
  forget(orderId: string) { this.entries.delete(orderId); }
  size() { return this.entries.size; }

  /** Call whenever a phone asks. Starts a refresh in the background only when needed. Returns true when one was started. */
  touch(orderId: string, from: Pt, to: Pt, now = Date.now()): boolean {
    let e = this.entries.get(orderId);
    if (!e) { e = { from, to, at: 0, result: null, busy: false, failedAt: 0, asked: 0 }; this.entries.set(orderId, e); }
    if (e.busy || this.inflight >= this.maxParallel) return false;
    if (e.failedAt && now - e.failedAt < ROUTE_FAIL_BACKOFF_MS) return false;
    const moved = metersBetween(e.from, from);
    const destMoved = metersBetween(e.to, to);
    const age = now - e.at;
    const need = !e.result || moved >= ROUTE_REFRESH_MOVE_M || destMoved >= ROUTE_DEST_MOVE_M || (age >= ROUTE_REFRESH_AGE_MS && moved >= 10);
    if (!need) return false;
    e.busy = true; this.inflight++; e.asked++;
    const entry = e;
    this.provider.route(from, to).then(
      (r) => { if (r) { entry.result = r; entry.from = from; entry.to = to; entry.at = Date.now(); entry.failedAt = 0; } else entry.failedAt = Date.now(); },
      () => { entry.failedAt = Date.now(); },
    ).finally(() => { entry.busy = false; this.inflight--; });
    return true;
  }
}

// ---------------------------------------------------------------- the answer

export type TrackInput = {
  orderId: string;
  status: string; // pending | accepted | out_for_delivery | completed | cancelled | rejected | returned
  rider: { lat: number; lng: number; accuracy?: number; at: number } | null; // the driver's last shared position (any age)
  customerLive: { lat: number; lng: number; accuracy?: number; at: number } | null; // the customer's live share (any age)
  customerSeen: { lat: number; lng: number; accuracy?: number; at: number } | null; // the customer's last shared place
  pin: Pt | null; // the place the customer pinned when ordering
  now?: number;
};

export type Tracking = {
  ok: true;
  orderId: string;
  phase: Phase;
  rider: { lat: number; lng: number; accuracy: number; ageSeconds: number; fresh: boolean } | null;
  customer: { lat: number; lng: number; accuracy: number; source: CustomerSource; ageSeconds: number | null } | null;
  route: { points: [number, number][]; provider: string; ageSeconds: number } | null; // ONE line: from the driver to the customer, only while on the way
  distanceM: number | null;
  distanceKind: 'road' | 'straight' | null;
  etaMinutes: number | null;
  headline: string;
  detail: string;
  serverTime: number;
};

export function pickCustomer(i: TrackInput, now: number): Tracking['customer'] {
  const live = i.customerLive && isPt(i.customerLive) ? i.customerLive : null;
  if (live && now - live.at <= CUSTOMER_LIVE_FRESH_MS) return { lat: live.lat, lng: live.lng, accuracy: Math.max(0, Number(live.accuracy) || 0), source: 'live', ageSeconds: Math.round((now - live.at) / 1000) };
  const seen = i.customerSeen && isPt(i.customerSeen) ? i.customerSeen : live; // a stale live share is still "last seen"
  if (seen) return { lat: seen.lat, lng: seen.lng, accuracy: Math.max(0, Number((seen as any).accuracy) || 0), source: 'last_seen', ageSeconds: Math.round((now - seen.at) / 1000) };
  if (i.pin && isPt(i.pin)) return { lat: i.pin.lat, lng: i.pin.lng, accuracy: 0, source: 'pinned', ageSeconds: null };
  return null;
}

const kmText = (m: number) => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);
const minText = (m: number) => (m <= 1 ? 'about 1 min' : m < 60 ? `about ${m} min` : `about ${Math.floor(m / 60)} h ${m % 60} min`);
const agoText = (s: number) => (s < 10 ? 'just now' : s < 90 ? `${s} seconds ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`);

/** Builds the single answer. `road` is the cached road (or null when none is known yet). */
export function buildTracking(i: TrackInput, audience: Audience, road: { result: RouteResult; at: number } | null): Tracking {
  const now = i.now ?? Date.now();
  const customer = pickCustomer(i, now);
  const riderAge = i.rider && isPt(i.rider) ? now - i.rider.at : Infinity;
  const riderFresh = riderAge <= RIDER_FRESH_MS;
  const rider = i.rider && isPt(i.rider) ? { lat: i.rider.lat, lng: i.rider.lng, accuracy: Math.max(0, Number(i.rider.accuracy) || 0), ageSeconds: Math.round(riderAge / 1000), fresh: riderFresh } : null;

  const base = { ok: true as const, orderId: i.orderId, serverTime: now, route: null as Tracking['route'], distanceM: null as number | null, distanceKind: null as Tracking['distanceKind'], etaMinutes: null as number | null };
  const done = (phase: Phase, headline: string, detail = ''): Tracking => ({ ...base, phase, rider: phase === 'on_the_way' || phase === 'near' || phase === 'arrived' || phase === 'rider_not_sharing' ? rider : null, customer, headline, detail });

  if (i.status === 'completed') return done('delivered', audience === 'customer' ? 'Your order was delivered' : 'Delivered', '');
  if (['cancelled', 'rejected', 'returned'].includes(i.status)) return done('stopped', audience === 'customer' ? 'This order is not being delivered' : 'This order is closed', '');
  if (i.status !== 'out_for_delivery') {
    return done('preparing', audience === 'customer' ? 'We are getting your order ready' : 'Waiting to go out for delivery', audience === 'customer' ? 'You can follow the delivery here once it is on the way.' : '');
  }
  // ---- out for delivery
  if (!rider || !riderFresh) {
    const last = rider ? `Last seen ${agoText(rider.ageSeconds)}.` : '';
    return {
      ...base, phase: 'rider_not_sharing', rider: rider, customer,
      headline: audience === 'customer' ? 'Your order is on the way' : 'Your location is not being shared',
      detail: audience === 'customer' ? `The delivery person has not shared a live location. ${last}`.trim() : `Turn on location sharing so the customer can follow you. ${last}`.trim(),
    };
  }
  const here: Pt = { lat: rider!.lat, lng: rider!.lng };
  let distanceM: number | null = null, kind: Tracking['distanceKind'] = null, eta: number | null = null;
  let route: Tracking['route'] = null;
  if (customer) {
    const straight = metersBetween(here, customer);
    if (road && road.result.points.length >= 2) {
      const pts = trimRoute(road.result.points, here);
      // remaining road length: the road's own length scaled by how much of it is left
      const total = pathLength(road.result.points);
      const left = pathLength(pts);
      const ratio = total > 0 ? Math.min(1, left / total) : 1;
      distanceM = Math.max(straight, road.result.distanceM * ratio);
      eta = Math.max(1, Math.round((road.result.durationS * ratio) / 60));
      kind = 'road';
      if (straight > ARRIVED_M) route = { points: pts, provider: road.result.provider, ageSeconds: Math.round((now - road.at) / 1000) };
    } else {
      distanceM = straight; kind = 'straight';
      eta = Math.max(1, Math.round((straight / 1000 / CITY_SPEED_KMH) * 60));
    }
  }
  const phase: Phase = distanceM == null ? 'on_the_way' : (customer && metersBetween(here, customer) <= ARRIVED_M ? 'arrived' : distanceM <= NEAR_M ? 'near' : 'on_the_way');
  const away = distanceM != null ? `${kmText(distanceM)} away${eta != null ? ` · ${minText(eta)}` : ''}${kind === 'straight' ? ' (straight line)' : ''}` : '';

  let headline: string, detail: string;
  if (audience === 'customer') {
    if (phase === 'arrived') { headline = 'The delivery person has arrived'; detail = 'Please come to the door.'; }
    else if (phase === 'near') { headline = 'Almost here, please get ready'; detail = away; }
    else { headline = distanceM != null ? away : 'Your order is on the way'; detail = distanceM != null ? 'Updated ' + agoText(rider!.ageSeconds) : 'The distance will show when your place is known.'; }
  } else {
    const who = !customer ? 'No location for this customer. Call them.'
      : customer.source === 'live' ? 'Customer is sharing live.'
      : customer.source === 'last_seen' ? `Customer's last shared place (${agoText(customer.ageSeconds ?? 0)}). Ask them to share live.`
      : "Customer's pinned place, not live. Ask them to share live.";
    if (phase === 'arrived') { headline = 'You are at the customer’s place'; detail = who; }
    else { headline = distanceM != null ? `${kmText(distanceM)} to the customer${eta != null ? ` · ${minText(eta)}` : ''}` : 'On the way'; detail = who; }
  }
  return { ...base, phase, rider, customer, route, distanceM: distanceM == null ? null : Math.round(distanceM), distanceKind: kind, etaMinutes: eta, headline, detail };
}

function pathLength(points: [number, number][]): number {
  let s = 0;
  for (let i = 1; i < points.length; i++) s += metersBetween({ lat: points[i - 1][0], lng: points[i - 1][1] }, { lat: points[i][0], lng: points[i][1] });
  return s;
}
