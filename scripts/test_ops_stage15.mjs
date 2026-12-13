// Nightly Head Agent schedule
import { dueNow, localHour, createNightly } from '../src/ops/headSchedule.ts';
import { createHeadAgent } from '../src/ops/headAgent.ts';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TZ = 'Asia/Kathmandu';
const H = 3600_000;
// 2026-11-12 02:30 in Nepal (UTC+5:45) = 2026-11-11 20:45 UTC
const at = (hh, mm) => Date.UTC(2026, 10, 11, 0, 0) + ((hh * 60 + mm) - 345) * 60_000;
console.log('A. clock');
ok(localHour(at(2, 30), TZ) === 2 && localHour(at(14, 5), TZ) === 14, 'shop hour is worked out in Nepal time');
console.log('B. when it is due');
ok(dueNow({ nowMs: at(2, 30), lastRunMs: at(2, 30) - 24 * H, tz: TZ, uptimeMs: 1e9 }) === 'night', 'night window, last run a day ago → night run');
ok(dueNow({ nowMs: at(2, 30), lastRunMs: at(2, 30) - 5 * H, tz: TZ, uptimeMs: 1e9 }) === null, 'ran 5 h ago (owner pressed the button) → no second run');
ok(dueNow({ nowMs: at(14, 0), lastRunMs: at(14, 0) - 24 * H, tz: TZ, uptimeMs: 1e9 }) === null, 'afternoon, last run 24 h ago → wait for the night');
ok(dueNow({ nowMs: at(14, 0), lastRunMs: at(14, 0) - 31 * H, tz: TZ, uptimeMs: 10 * 60_000 }) === 'catchup', 'app slept through the night (31 h) → catch-up after it wakes');
ok(dueNow({ nowMs: at(14, 0), lastRunMs: at(14, 0) - 31 * H, tz: TZ, uptimeMs: 30_000 }) === null, 'catch-up waits until the app has been up 3 minutes');
ok(dueNow({ nowMs: at(14, 0), lastRunMs: null, tz: TZ, uptimeMs: 10 * 60_000 }) === 'catchup', 'never ran → catch-up');
ok(dueNow({ nowMs: at(5, 0), lastRunMs: at(5, 0) - 24 * H, tz: TZ, uptimeMs: 1e9 }) === null, '05:00 is outside the window');
console.log('C. the runner');
{
  let now = at(2, 30), stored = at(2, 30) - 24 * H, runs = [];
  const n = createNightly({ tz: TZ, now: () => now, uptimeMs: () => 1e9, readLast: async () => stored, writeLast: async (ms) => { stored = ms; }, run: (w) => runs.push(w) });
  ok((await n.tick()) === 'night' && runs.length === 1, 'tick starts the night run');
  ok(stored === now, 'and writes the time first (a restart cannot repeat it)');
  now += 10 * 60_000; await n.tick(); ok(runs.length === 1, 'the next tick 10 minutes later does nothing');
  // cloud unreadable
  let runs2 = []; const n2 = createNightly({ tz: TZ, now: () => at(2, 40), uptimeMs: () => 1e9, readLast: async () => { throw new Error('offline'); }, writeLast: async () => { throw new Error('offline'); }, run: (w) => runs2.push(w) });
  await n2.tick(); await n2.tick(); ok(runs2.length === 1, 'cloud offline: runs once and does not repeat every tick');
  // a manual run marks the time
  let runs3 = []; const n3 = createNightly({ tz: TZ, now: () => at(2, 40), uptimeMs: () => 1e9, readLast: async () => null, writeLast: async () => {}, run: (w) => runs3.push(w) });
  n3.mark(at(2, 35)); await n3.tick(); ok(runs3.length === 0, 'a run the owner just pressed counts');
}
console.log('D. head agent kinds and callback');
{
  const events = []; let fin = null;
  const h = createHeadAgent({ hubStatus: () => ({ agents: [] }), hubRun: async () => {}, center: async () => ({ agents: [] }), sync: async () => ({ ok: true, wrote: 0 }), backup: async () => ({}), drill: async () => ({ ok: true }), securityRecent: () => [], recentErrors: () => [], history: (a, d, by) => events.push([a, by]), onFinished: (j) => { fin = j; }, stepTimeoutMs: 500 });
  const s = h.start('night');
  for (let i = 0; i < 300 && h.get(s.id).state === 'running'; i++) await sleep(10);
  ok(h.get(s.id).by === 'night' && fin?.id === s.id && fin.state === 'done', 'night run is labelled and the callback fires once finished');
  ok(events.some((e) => e[0] === 'head.run' && e[1] === 'night'), 'history says it was the night run');
}
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
