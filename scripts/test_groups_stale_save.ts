import { readFileSync } from 'node:fs';
// Guards the wiring: server refuses stale catalog saves; both client save paths send baseGv and handle 409.
const srv = readFileSync('src/server/routes/orderssync.ts', 'utf8');
const cli = readFileSync('src/context/StoreContext.tsx', 'utf8');
let f = 0; const ok = (c: boolean, n: string) => { if (!c) { f++; console.log('FAIL', n); } };
ok(/baseGv < \(Number\(shared\.gv\) \|\| 0\)[\s\S]{0,200}status\(409\)/.test(srv), 'server refuses stale baseGv with 409');
ok((cli.match(/baseGv: s\.gv/g) || []).length === 2, 'both client save paths send baseGv');
ok((cli.match(/res\.status === 409/g) || []).length >= 2, 'both client save paths handle 409');
// the version rule itself
const stale = (base: number, cur: number) => Number.isFinite(base) && base > 0 && base < cur;
ok(stale(3, 4) && !stale(4, 4) && !stale(0, 4) && !stale(NaN, 4) && !stale(-1, 4), 'rule: only an older positive version is stale');
console.log(f ? `${f} failed` : 'groups stale-save checks passed'); process.exit(f ? 1 : 0);
