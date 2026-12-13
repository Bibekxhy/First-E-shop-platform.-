import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeJsonDurable, readJsonDurable } from '../src/storage/durableStore.ts';
import { applyBackup } from '../src/storage/restoreBackup.ts';

let fail = 0;
const check = (n: string, ok: boolean) => { console.log(`[${ok ? 'PASS' : 'FAIL'}] ${n}`); if (!ok) fail++; };

// 1. a "live" shop with real data
const live = {
  gv: 5, sv: 3, ov: 9,
  groups: [{ id: 'g1', items: [{ id: 'p1', name: 'Shirt' }] }],
  settings: { shopName: 'Shop', ownerId: 'owner', ownerPasswordHash: 'HASH-NEW', serviceId: 's', servicePasskeyHash: 'S-NEW', whatsapp: '+977-9800000099' },
  orders: [{ id: 'o1', customerNumber: 'NP-1' }],
  customers: [{ customerNumber: 'NP-1', phone: '9801112223', name: 'Ram', passHash: 'x' }]
};
// the same shape buildBackup() in server.ts produces (secrets removed)
const settings: any = { ...live.settings }; delete settings.ownerPasswordHash; delete settings.servicePasskeyHash;
const backup = { kind: 'shop-backup', version: 1, exportedAt: 'x', customers: live.customers, orders: live.orders, groups: live.groups, settings };
check('backup file holds no password hashes', !JSON.stringify(backup).includes('HASH-NEW') && !JSON.stringify(backup).includes('S-NEW'));

// 2. disaster: a fresh empty server (new default logins) + restore
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-'));
const f = path.join(dir, 'backup.json');
fs.writeFileSync(f, JSON.stringify(backup));
writeJsonDurable(path.join(dir, 'store.json'), { gv: 1, sv: 1, ov: 0, groups: [], settings: { ownerId: 'owner', ownerPasswordHash: 'FRESH-OWNER', serviceId: 's', servicePasskeyHash: 'FRESH-S' }, orders: [], customers: [] });
const tsxBin = fs.existsSync(path.resolve('node_modules/.bin/tsx')) ? path.resolve('node_modules/.bin/tsx') : 'tsx';
const out = execFileSync(tsxBin, ['scripts/restore_backup.ts', f, dir], { encoding: 'utf8' });
check('restore tool reports the counts', /Restored 1 customers, 1 orders, 1 product groups/.test(out));
const st: any = readJsonDurable(path.join(dir, 'store.json')).data;
check('customers back', st.customers.length === 1 && st.customers[0].phone === '9801112223' && st.customers[0].passHash === 'x');
check('orders back', st.orders[0].id === 'o1');
check('products back', st.groups[0].items[0].name === 'Shirt');
check('shop settings back', st.settings.whatsapp === '+977-9800000099');
check('current logins kept (not replaced by the backup)', st.settings.ownerPasswordHash === 'FRESH-OWNER' && st.settings.servicePasskeyHash === 'FRESH-S');
check('versions bumped so open pages refresh', st.gv > 1 && st.ov > 0);
const crit: any = readJsonDurable(path.join(dir, 'customers_orders.json')).data;
check('customers_orders.json written too', crit.customers.length === 1 && crit.orders.length === 1);
let threw = false; try { applyBackup({}, { hello: 1 }); } catch { threw = true; }
check('a wrong file is refused', threw);

fs.rmSync(dir, { recursive: true, force: true });
console.log(fail ? `${fail} FAILED` : 'All restore checks passed.');
process.exit(fail ? 1 : 0);
