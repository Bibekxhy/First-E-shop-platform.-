// The shop's routes (every URL it answers, in the order Express checks them) must not change by accident.
// Moving code out of server.ts into src/server/routes/*.ts must keep this list identical.
// Run: node scripts/test_route_table.mjs        To accept a deliberate change: node scripts/test_route_table.mjs --update
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { routeTable } from './route_table.mjs';
const snap = path.join(path.dirname(fileURLToPath(import.meta.url)), 'route_table.snapshot.txt');
const now = routeTable();
if (process.argv.includes('--update')) { fs.writeFileSync(snap, now.join('\n') + '\n'); console.log('snapshot updated: ' + now.length + ' entries'); process.exit(0); }
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const was = fs.readFileSync(snap, 'utf8').split('\n').filter(Boolean);
ok(now.length > 100, 'the route list was read (' + now.length + ' entries)');
const missing = was.filter((r) => !now.includes(r)), added = now.filter((r) => !was.includes(r));
ok(!missing.length, 'no route disappeared', '\n    missing: ' + missing.slice(0, 5).join('\n             ') + '\n    (removed on purpose? run  node scripts/test_route_table.mjs --update)');
// a NEW route (for example from the app side) is welcome and does not fail the run; it is listed so it can be added to the snapshot
if (added.length) console.log('  note ' + added.length + ' route(s) are not in the snapshot yet (fine; run  node scripts/test_route_table.mjs --update  to record them):\n         ' + added.slice(0, 6).join('\n         '));
ok(JSON.stringify(now.filter((r) => was.includes(r))) === JSON.stringify(was.filter((r) => now.includes(r))), 'the routes that were already there are still in the same order (the first match wins, so order matters)');
const keys = now.filter((r) => /^app\.(get|post|put|delete|patch)\(/.test(r)).map((r) => r.replace(/^app\.(\w+)\('([^']+)'.*/, '$1 $2'));
const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
ok(!dup.length, 'no URL is registered twice with the same method', dup.join(', '));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
