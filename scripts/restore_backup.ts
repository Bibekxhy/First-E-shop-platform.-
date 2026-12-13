// Usage:  npx tsx scripts/restore_backup.ts path/to/shop-backup-2026-11-06.json [dataDir]
// STOP the server first, run this, then start the server again.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonDurable, writeJsonDurable } from '../src/storage/durableStore.ts';
import { applyBackup } from '../src/storage/restoreBackup.ts';

const [file, dirArg] = process.argv.slice(2);
if (!file) { console.error('Usage: tsx scripts/restore_backup.ts <backup.json> [dataDir]'); process.exit(1); }
const dataDir = path.resolve(dirArg || process.env.DATA_DIR || path.resolve(process.cwd(), 'data'));
const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
const storeFile = path.join(dataDir, 'store.json');
const current = readJsonDurable<any>(storeFile).data || {};
const next = applyBackup(current, backup);
writeJsonDurable(storeFile, next);
writeJsonDurable(path.join(dataDir, 'customers_orders.json'), { customers: next.customers, orders: next.orders, savedAt: new Date().toISOString() });
console.log(`Restored ${next.customers.length} customers, ${next.orders.length} orders, ${(next.groups || []).length} product groups into ${dataDir}`);
