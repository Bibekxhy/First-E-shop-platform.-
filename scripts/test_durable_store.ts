import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonDurable, writeJsonDurable, dailySnapshot, mergeCritical } from '../src/storage/durableStore.ts';

let fail = 0;
const check = (name: string, ok: boolean) => { console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}`); if (!ok) fail++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durable-'));
const f = path.join(dir, 'store.json');

check('missing file reads as none', readJsonDurable(f).source === 'none');
writeJsonDurable(f, { v: 1 });
check('written file reads back', readJsonDurable<any>(f).data?.v === 1);
writeJsonDurable(f, { v: 2 });
check('previous version kept as .bak', JSON.parse(fs.readFileSync(f + '.bak', 'utf8')).v === 1);
check('no temp file left behind', !fs.existsSync(f + '.tmp'));

fs.writeFileSync(f, '{"v":3,"cut-off');
const r = readJsonDurable<any>(f);
check('corrupt main file falls back to .bak', r.source === 'backup' && r.data.v === 1);
check('corrupt file is kept aside, not deleted', !!r.corruptMovedTo && fs.existsSync(r.corruptMovedTo!));

fs.rmSync(f, { force: true }); fs.rmSync(f + '.bak', { force: true });
fs.writeFileSync(f, 'garbage');
check('corrupt with no backup -> none (caller starts fresh but file kept)', readJsonDurable(f).source === 'none');

// a bad main file must not overwrite a good .bak
const g = path.join(dir, 'g.json');
writeJsonDurable(g, { ok: 1 }); writeJsonDurable(g, { ok: 2 });
fs.writeFileSync(g, 'broken');
writeJsonDurable(g, { ok: 3 });
check('broken main never replaces good backup', JSON.parse(fs.readFileSync(g + '.bak', 'utf8')).ok === 1 || JSON.parse(fs.readFileSync(g + '.bak', 'utf8')).ok === 2);

// merge: customers lost from main file come back from the small file
const crit = { customers: [{ customerNumber: 'NP-1', phone: '9801112223' }, { customerNumber: 'NP-2', phone: '9812345678' }], orders: [{ id: 'o1' }] };
let m = mergeCritical([{ customerNumber: 'NP-1', phone: '9801112223', name: 'main' }], [], true, crit);
check('missing customer restored, existing kept (main wins)', m.customers.length === 2 && m.customers.find((c) => c.customerNumber === 'NP-1').name === 'main' && m.restoredCustomers === 1);
check('orders NOT resurrected when main file loaded fine', m.orders.length === 0);
m = mergeCritical(undefined, undefined, false, crit);
check('everything restored when main file is lost', m.customers.length === 2 && m.orders.length === 1);
m = mergeCritical([{ customerNumber: 'NP-9', phone: '+977-9812345678' }], [], true, crit);
check('same phone under another number is not duplicated', m.customers.filter((c) => String(c.phone).includes('9812345678')).length === 1);

// daily snapshot keeps only N
const bd = path.join(dir, 'bk');
for (let i = 1; i <= 5; i++) dailySnapshot(bd, 'co', { i }, 3, new Date(`2026-01-0${i}T10:00:00Z`));
check('daily snapshots pruned to 3', fs.readdirSync(bd).length === 3);

fs.rmSync(dir, { recursive: true, force: true });
console.log(fail ? `${fail} FAILED` : 'All durable-store checks passed.');
process.exit(fail ? 1 : 0);
