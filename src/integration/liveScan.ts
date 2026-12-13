// Live scan: the integration documents are no longer only hand-written. Every time they are asked for, the real code is read
// (server routes, components, saved data shape, repair agents) and compared with the written descriptions.
// A new endpoint, screen or setting therefore shows up by itself, flagged "auto-discovered" until someone writes it up.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface LiveRoute { method: string; path: string; guard: string; source: string; group: string; bodyFields: string[]; queryFields: string[]; statusCodes: number[] }
export interface LiveGroup { id: string; title: string; roles: string[]; routes: Array<{ method: string; path: string; guard: string; bodyFields: string[]; queryFields: string[]; statusCodes: number[] }>; documented: number; undocumented: number }
export interface LiveComponent { name: string; file: string; lines: number }
export interface LiveField { name: string; type: string }

const METHODS = 'get|post|put|delete|patch';
const ROUTE_RE = new RegExp(`\\b(app|router)\\.(${METHODS})\\(\\s*(['"\`])(\\/[^'"\`]*)\\3\\s*(?:,|\\))(.*)$`);

/** Names shown to the owner for the groups we know. Anything else gets a readable name made from its path. */
const GROUP_TITLES: Record<string, string> = {
  'auth': 'Sign-in and security', 'customers': 'Customers', 'products': 'Products', 'categories': 'Categories',
  'orders': 'Orders', 'settings': 'Shop settings', 'sync': 'Live sync', 'push': 'Push notifications',
  'reset': 'Full reset (owner)', 'restore': 'Restore from a file (owner)', 'owner/backup': 'Backups (owner)',
  'owner/mail': 'Gmail connect (owner)', 'ops/head': 'Head Agent (Fix everything)', 'ops/email': 'E-mail queue',
  'ops/trash': 'Recycle bin', 'ops/backup': 'Backups (operations)', 'ops/mirror': 'Cloud copy', 'ops/recovery': 'Safe recovery',
  'ops/center': 'Operations Center', 'ops/health': 'Health', 'ops/repair': 'Repair agents', 'ops/live': 'Live feed',
  'ops/incidents': 'Incident log', 'ops/durable': 'Cloud copy status', 'ops/data-check': 'Data check',
  'chat': 'AI shopping assistant', 'visual-search': 'Visual search', 'ai-classify-product': 'AI product helper',
  'img': 'Product photos', 'health': 'Health ping', 'v1/integration': 'Android integration (this system)', 'v1': 'Android integration (this system)'
};

const normPath = (p: string) => p.replace(/\{[^}]*\}/g, ':p').replace(/:[A-Za-z_][A-Za-z0-9_]*/g, ':p').replace(/\/+$/, '').toLowerCase() || '/';
export const routeKey = (method: string, p: string) => `${method.toUpperCase()} ${normPath(p)}`;

const guardOf = (rest: string): string => {
  const roles = rest.match(/requireRole\(([^)]*)\)/);
  if (roles) return roles[1].replace(/['"\s]/g, '').split(',').filter(Boolean).join('|') || 'signed-in';
  if (/requireOwner\b/.test(rest)) return 'owner';
  if (/requireSignedIn|requireSession|requireAuth/.test(rest)) return 'signed-in';
  if (/authenticateIntegration/.test(rest)) return 'integration-key|owner|service';
  return 'public-or-checked-inside';
};

const groupOf = (p: string): string => {
  const segs = p.split('/').filter(Boolean);
  if (segs[0] === 'api') segs.shift();
  const keep: string[] = [];
  for (const s of segs) { if (s.startsWith(':') || s.startsWith('{')) break; keep.push(s); if (keep.length === 2) break; }
  if (!keep.length) return 'misc';
  const two = keep.join('/');
  if (GROUP_TITLES[two]) return two;
  if (GROUP_TITLES[keep[0]]) return keep[0];
  return keep[0] === 'ops' || keep[0] === 'owner' ? two : keep[0];
};
const titleOf = (id: string) => GROUP_TITLES[id] || id.split('/').map((w) => w.replace(/[-_]/g, ' ')).join(' · ').replace(/^./, (c) => c.toUpperCase());

function listFiles(dir: string, exts: string[], skip: (p: string) => boolean, out: string[] = []): string[] {
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    if (n === 'node_modules' || n.startsWith('.')) continue;
    const p = path.join(dir, n);
    if (skip(p)) continue;
    let st: fs.Stats; try { st = fs.statSync(p); } catch { continue; }
    if (st.isDirectory()) listFiles(p, exts, skip, out);
    else if (exts.some((e) => n.endsWith(e))) out.push(p);
  }
  return out;
}

export interface LiveScan {
  scannedAt: string;
  lastCodeChangeAt: string;
  routes: LiveRoute[];
  groups: LiveGroup[];
  components: LiveComponent[];
  fields: Record<string, LiveField[]>;
  stats: { routes: number; documentedRoutes: number; undocumentedRoutes: number; staleDocs: number; components: number; undocumentedComponents: number; groups: number };
  undocumentedRoutes: Array<{ method: string; path: string; group: string; guard: string; source: string; bodyFields: string[]; queryFields: string[]; statusCodes: number[] }>;
  staleDocs: Array<{ method: string; path: string }>;
  undocumentedComponents: LiveComponent[];
  fingerprint: string;
}

const SECRET_FIELD = /pass(word)?|hash|token|secret|salt|key|otp|code/i;
const typeOf = (v: any): string => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;

/** The shape of the data as it really is right now (names and types only, never values). */
export function inferFields(sample: any[], limit = 60): LiveField[] {
  const seen = new Map<string, Set<string>>();
  for (const row of sample.slice(0, limit)) {
    if (!row || typeof row !== 'object') continue;
    for (const [k, v] of Object.entries(row)) { if (SECRET_FIELD.test(k)) continue; (seen.get(k) || seen.set(k, new Set()).get(k)!).add(typeOf(v)); }
  }
  return [...seen.entries()].map(([name, t]) => ({ name, type: [...t].join('|') })).sort((a, b) => a.name.localeCompare(b.name));
}

export interface ScanInput {
  rootDir?: string;
  documentedRoutes: Array<{ method: string; path: string }>;
  documentedComponents: Array<{ name: string; sourceFile?: string }>;
  data?: { customers?: any[]; orders?: any[]; groups?: any[]; settings?: any };
}

let cache: { key: string; routes: LiveRoute[]; components: LiveComponent[]; changed: number } | null = null;

export function scanLive(inp: ScanInput): LiveScan {
  const root = inp.rootDir || process.cwd();
  const skipDirs = (p: string) => /[\\/](dist|build|coverage|data|public|scripts|docs)([\\/]|$)/.test(p.slice(root.length));
  const codeFiles = [path.join(root, 'server.ts'), ...listFiles(path.join(root, 'src'), ['.ts'], (p) => skipDirs(p) || /[\\/]src[\\/]components([\\/]|$)/.test(p))].filter((f) => fs.existsSync(f));
  const compFiles = listFiles(path.join(root, 'src', 'components'), ['.tsx'], () => false);
  let newest = 0; let sig = '';
  for (const f of [...codeFiles, ...compFiles]) { try { const st = fs.statSync(f); newest = Math.max(newest, st.mtimeMs); sig += `${f}:${st.size}:${Math.round(st.mtimeMs)};`; } catch { /* gone */ } }
  const key = crypto.createHash('sha1').update(sig).digest('hex');
  if (!cache || cache.key !== key) {
    const routes: LiveRoute[] = [];
    for (const f of codeFiles) {
      let txt = ''; try { txt = fs.readFileSync(f, 'utf8'); } catch { continue; }
      const rel = path.relative(root, f).replace(/\\/g, '/');
      const prefix = rel.endsWith('integration/serverIntegration.ts') ? '/api/v1/integration' : '';
      const lines = txt.split('\n');
      const starts: number[] = [];
      lines.forEach((line, i) => { if (ROUTE_RE.test(line) && !line.trim().startsWith('//') && !line.trim().startsWith('*')) starts.push(i); });
      lines.forEach((line, i) => {
        const m = line.match(ROUTE_RE); if (!m) return;
        if (line.trim().startsWith('//') || line.trim().startsWith('*')) return;
        const nextStart = starts.find((x) => x > i) ?? lines.length;
        const win = lines.slice(i, Math.min(nextStart, i + 70)).join('\n');
        const bodyFields = new Set<string>(); const queryFields = new Set<string>(); const codes = new Set<number>();
        for (const b of win.matchAll(/req\.body\??\.([A-Za-z_][A-Za-z0-9_]*)/g)) bodyFields.add(b[1]);
        for (const b of win.matchAll(/req\.query\??\.([A-Za-z_][A-Za-z0-9_]*)/g)) queryFields.add(b[1]);
        for (const d of win.matchAll(/const\s*\{([^}]*)\}\s*=\s*\(?(?:req\.body|req\.query)\b[^)]*\)?/g)) {
          const target = /req\.query/.test(d[0]) ? queryFields : bodyFields;
          for (const nm of d[1].split(',')) { const k = nm.split(':')[0].split('=')[0].replace(/[.\s]/g, ''); if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) target.add(k); }
        }
        for (const c of win.matchAll(/\.status\((\d{3})\)/g)) codes.add(Number(c[1]));
        let p = m[4];
        let guard = guardOf(m[5] || '');
        if (m[1] === 'router' && !prefix) return;
        if (m[1] === 'router') p = prefix + (p === '/' ? '' : p);
        if (p === '/openapi.json' && m[1] === 'app') return;
        routes.push({ method: m[2].toUpperCase(), path: p, guard, source: `${rel}:${i + 1}`, group: groupOf(p), bodyFields: [...bodyFields].sort(), queryFields: [...queryFields].sort(), statusCodes: [...codes].sort() });
      });
    }
    // the router also answers /api/v1/openapi.json through a small forwarder in server.ts
    routes.push({ method: 'GET', path: '/api/v1/openapi.json', guard: 'integration-key|owner|service', source: 'server.ts', group: 'v1/integration', bodyFields: [], queryFields: [], statusCodes: [] });
    const uniq = new Map<string, LiveRoute>();
    for (const r of routes) { const k = routeKey(r.method, r.path); if (!uniq.has(k)) uniq.set(k, r); }
    const components: LiveComponent[] = compFiles.map((f) => {
      let lines = 0; try { lines = fs.readFileSync(f, 'utf8').split('\n').length; } catch { /* */ }
      return { name: path.basename(f, '.tsx'), file: path.relative(root, f).replace(/\\/g, '/'), lines };
    }).sort((a, b) => a.name.localeCompare(b.name));
    cache = { key, routes: [...uniq.values()].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)), components, changed: newest };
  }

  const docKeys = new Set(inp.documentedRoutes.map((d) => routeKey(d.method, d.path)));
  const liveKeys = new Set(cache.routes.map((r) => routeKey(r.method, r.path)));
  const undocumentedRoutes = cache.routes.filter((r) => !docKeys.has(routeKey(r.method, r.path))).map((r) => ({ method: r.method, path: r.path, group: r.group, guard: r.guard, source: r.source, bodyFields: r.bodyFields, queryFields: r.queryFields, statusCodes: r.statusCodes }));
  const staleDocs = inp.documentedRoutes.filter((d) => !liveKeys.has(routeKey(d.method, d.path))).map((d) => ({ method: d.method, path: d.path }));
  const gm = new Map<string, LiveGroup>();
  for (const r of cache.routes) {
    const g = gm.get(r.group) || { id: r.group, title: titleOf(r.group), roles: [], routes: [], documented: 0, undocumented: 0 };
    g.routes.push({ method: r.method, path: r.path, guard: r.guard, bodyFields: r.bodyFields, queryFields: r.queryFields, statusCodes: r.statusCodes });
    if (!g.roles.includes(r.guard)) g.roles.push(r.guard);
    if (docKeys.has(routeKey(r.method, r.path))) g.documented++; else g.undocumented++;
    gm.set(r.group, g);
  }
  const docComps = new Set(inp.documentedComponents.flatMap((c) => [c.name.toLowerCase(), path.basename(c.sourceFile || '', '.tsx').toLowerCase()].filter(Boolean)));
  const undocumentedComponents = cache.components.filter((c) => !docComps.has(c.name.toLowerCase()));

  const d = inp.data || {};
  const fields: Record<string, LiveField[]> = {
    customer: inferFields(d.customers || []),
    order: inferFields(d.orders || []),
    settings: d.settings ? inferFields([d.settings]) : [],
    catalogGroup: inferFields(Array.isArray(d.groups) ? d.groups : [])
  };
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ r: [...liveKeys].sort(), c: cache.components.map((c) => c.name), f: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.map((x) => x.name + ':' + x.type)])) })).digest('hex');

  return {
    scannedAt: new Date().toISOString(),
    lastCodeChangeAt: new Date(cache.changed || 0).toISOString(),
    routes: cache.routes, groups: [...gm.values()].sort((a, b) => b.undocumented - a.undocumented || a.title.localeCompare(b.title)),
    components: cache.components, fields,
    stats: { routes: cache.routes.length, documentedRoutes: cache.routes.length - undocumentedRoutes.length, undocumentedRoutes: undocumentedRoutes.length, staleDocs: staleDocs.length, components: cache.components.length, undocumentedComponents: undocumentedComponents.length, groups: gm.size },
    undocumentedRoutes, staleDocs, undocumentedComponents, fingerprint
  };
}
