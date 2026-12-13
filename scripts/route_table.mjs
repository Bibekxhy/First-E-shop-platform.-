// The list of routes the shop registers, in the order Express sees them (order matters: the first match wins).
// Reads server.ts and src/server/routes/*.ts as plain text (no packages needed): `app.get('/x', mw, ...)` lines, and the
// `registerSomethingRoutes(app, ...)` calls, which are expanded to the routes inside that module.
// Used by scripts/test_route_table.mjs so that moving code out of server.ts can never silently drop, add or reorder a route.
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const METHODS = 'get|post|put|delete|patch|all|use';
const squash = (s) => s.replace(/\s+/g, ' ').trim();

/** `app.<method>(<path>, <middleware...>` up to where the handler starts */
function routesIn(text, expand) {
  const lines = text.split('\n'); const out = [];
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    // a route registered with `app.` or `router.` at the start of a line (any indentation inside a register function)
    const m = L.match(new RegExp(`^\\s*(app|router)\\.(${METHODS})\\(`));
    if (m) {
      // join the call's first lines (comments dropped) until the handler itself starts
      const HANDLER = /(?:async\s*)?\(\s*(?:_req|req|_)\b|async\s*\(|function\s*\(|=>/;
      let acc = '';
      for (let j = i; j < Math.min(lines.length, i + 6); j++) {
        acc = squash(acc + ' ' + lines[j].replace(/\s\/\/.*$/, ''));
        const k = acc.search(HANDLER);
        if (k > 0) { acc = acc.slice(0, k); break; }
        const e = acc.indexOf(');'); if (e > 0) { acc = acc.slice(0, e + 2); break; }
      }
      out.push(squash(acc).replace(/,\s*$/, ''));
      continue;
    }
    const r = L.match(/^\s*(?:[A-Za-z]+\s*=\s*)?(register[A-Za-z]+)\(\s*app\b/); // also `holder = registerXRoutes(app, …)`
    if (r) { if (expand[r[1]]) out.push(...expand[r[1]]); else out.push(`[${r[1]}]`); }
  }
  return out;
}

export function routeTable() {
  const dir = path.join(ROOT, 'src/server/routes');
  const expand = {};
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).sort() : [];
  // a module may call another module's register function; expand in two passes
  const texts = files.map((f) => ({ f, t: fs.readFileSync(path.join(dir, f), 'utf8') }));
  for (let pass = 0; pass < 3; pass++) for (const { t } of texts) {
    for (const m of t.matchAll(/export function (register[A-Za-z]+)\s*\(/g)) {
      const start = m.index; const next = t.indexOf('\nexport function ', start + 10);
      expand[m[1]] = routesIn(t.slice(start, next < 0 ? undefined : next), expand);
    }
  }
  return routesIn(fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8'), expand);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(routeTable().join('\n'));
