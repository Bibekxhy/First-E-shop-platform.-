#!/usr/bin/env node
/**
 * Simple load test (no packages needed, Node 18+).
 *   node scripts/loadtest.mjs https://your-shop.example.com 500 60
 *   args: base URL, number of simulated visitors (default 200), seconds to run (default 30)
 * Every visitor opens the home page once, then checks /api/sync every 4 s (the app's backup check),
 * as shoppers browsing do. It reports requests/second, slow-answer times and errors.
 * Run it against a TEST copy, or at a quiet hour - it really loads the server. Only test a site you own.
 */
const base = (process.argv[2] || '').replace(/\/$/, '');
const users = Number(process.argv[3] || 200);
const seconds = Number(process.argv[4] || 30);
if (!/^https?:\/\//.test(base)) { console.error('Usage: node scripts/loadtest.mjs <base-url> [visitors] [seconds]'); process.exit(1); }

const times = []; let errors = 0; let total = 0; const statuses = {};
const hit = async (path) => {
  const t0 = performance.now();
  try {
    const r = await fetch(base + path, { headers: { 'accept-encoding': 'gzip' } });
    await r.arrayBuffer();
    statuses[r.status] = (statuses[r.status] || 0) + 1;
    if (r.status >= 500) errors++;
  } catch { errors++; statuses.network = (statuses.network || 0) + 1; }
  times.push(performance.now() - t0); total++;
};
const end = Date.now() + seconds * 1000;
const visitor = async (i) => {
  await new Promise((r) => setTimeout(r, Math.random() * 3000)); // visitors arrive spread over 3 s
  await hit('/');
  while (Date.now() < end) { await hit('/api/sync?gv=1&sv=1&ov=1'); await new Promise((r) => setTimeout(r, 4000)); }
};
const started = Date.now();
console.log(`Testing ${base} with ${users} visitors for ${seconds}s ...`);
await Promise.all(Array.from({ length: users }, (_, i) => visitor(i)));
const secs = (Date.now() - started) / 1000;
times.sort((a, b) => a - b);
const pct = (p) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))] || 0);
console.log(`requests: ${total}  (${(total / secs).toFixed(1)}/s)   errors: ${errors}  (${((errors / Math.max(total, 1)) * 100).toFixed(2)}%)`);
console.log(`answer time ms:  median ${pct(0.5)}   95% ${pct(0.95)}   99% ${pct(0.99)}   slowest ${Math.round(times[times.length - 1] || 0)}`);
console.log('status codes:', JSON.stringify(statuses));
const bad = errors / Math.max(total, 1) > 0.01 || pct(0.95) > 1500;
console.log(bad ? 'RESULT: struggling - errors above 1% or 95% of answers slower than 1.5 s.' : 'RESULT: healthy at this load.');
