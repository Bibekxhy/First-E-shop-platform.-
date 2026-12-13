// Backup and Recovery Specialist: complete, checksummed, verified backups with a retention rule.
// A backup is a gzip file: { manifest, payload } where manifest.sha256 is the hash of the payload text.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { DurableStore } from './durable/types';
import { validateCustomer, validateOrder } from './guardian';

export const BACKUP_PREFIX = 'ops-backup-';
const nameFor = (d = new Date()) => `${BACKUP_PREFIX}${d.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}.json.gz`;
const dateFromName = (n: string): Date | null => {
  const m = /^ops-backup-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.json\.gz$/.exec(n);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
};

export interface BackupSource { gv: number; sv: number; ov: number; pv?: number; groups: any[] | null; settings: any | null; orders: any[]; customers: any[]; feedback?: any[]; promos?: any[] }

export const encodeBackup = (st: BackupSource, credentials: any | null) => {
  const settings = { ...(st.settings || {}) }; delete settings.ownerPasswordHash; delete settings.servicePasskeyHash;
  const payload = JSON.stringify({ customers: st.customers, orders: st.orders, feedback: st.feedback || [], promos: st.promos || [], groups: st.groups, settings, versions: { gv: st.gv, sv: st.sv, ov: st.ov, pv: st.pv || 0 }, credentials });
  const manifest = {
    kind: 'ops-backup', version: 1, createdAt: new Date().toISOString(),
    counts: { customers: st.customers.length, orders: st.orders.length, groups: (st.groups || []).length },
    sha256: crypto.createHash('sha256').update(payload).digest('hex'), bytes: payload.length
  };
  return { name: nameFor(), data: zlib.gzipSync(JSON.stringify({ manifest, payload })), manifest };
};

export const decodeBackup = (data: Buffer): { ok: true; manifest: any; body: any } | { ok: false; error: string } => {
  try {
    const wrap = JSON.parse(zlib.gunzipSync(data).toString('utf8'));
    if (wrap?.manifest?.kind !== 'ops-backup' || typeof wrap.payload !== 'string') return { ok: false, error: 'not an ops backup' };
    const sum = crypto.createHash('sha256').update(wrap.payload).digest('hex');
    if (sum !== wrap.manifest.sha256) return { ok: false, error: 'checksum mismatch (file is damaged)' };
    return { ok: true, manifest: wrap.manifest, body: JSON.parse(wrap.payload) };
  } catch (e: any) { return { ok: false, error: 'unreadable: ' + String(e?.message || e).slice(0, 100) }; }
};

/** Restores the backup into a TEMPORARY folder in the shop's own file format and checks it. The live shop is never touched. */
export const verifyBackup = (data: Buffer) => {
  const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];
  const d = decodeBackup(data);
  checks.push({ name: 'file readable and checksum matches', ok: d.ok, detail: d.ok ? undefined : d.error });
  if (!d.ok) return { ok: false, checks };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-verify-'));
  try {
    fs.writeFileSync(path.join(tmp, 'customers_orders.json'), JSON.stringify({ customers: d.body.customers, orders: d.body.orders }));
    fs.writeFileSync(path.join(tmp, 'store.json'), JSON.stringify({ groups: d.body.groups, settings: d.body.settings, ...d.body.versions, customers: d.body.customers, orders: d.body.orders }));
    const back = JSON.parse(fs.readFileSync(path.join(tmp, 'customers_orders.json'), 'utf8'));
    const m = d.manifest.counts;
    checks.push({ name: 'customer count matches', ok: back.customers.length === m.customers, detail: `${back.customers.length} / ${m.customers}` });
    checks.push({ name: 'order count matches', ok: back.orders.length === m.orders, detail: `${back.orders.length} / ${m.orders}` });
    const badC = back.customers.filter((c: any) => validateCustomer(c).length).length;
    const badO = back.orders.filter((o: any) => validateOrder(o).length).length;
    checks.push({ name: 'customers have the required fields', ok: badC === 0, detail: badC ? `${badC} with problems` : undefined });
    checks.push({ name: 'orders have the required fields', ok: badO === 0, detail: badO ? `${badO} with problems (they are still kept in the backup)` : undefined });
    const store = JSON.parse(fs.readFileSync(path.join(tmp, 'store.json'), 'utf8'));
    checks.push({ name: 'catalog restored', ok: (store.groups || []).length === m.groups, detail: `${(store.groups || []).length} / ${m.groups}` });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  // order problems are only warnings: a verified backup must hold the data exactly as the shop had it
  return { ok: checks.filter((c) => !/required fields/.test(c.name)).every((c) => c.ok), checks, manifest: d.manifest };
};

/** Which backup files to keep: newest 3 always, 14 newest days, 8 newest weeks. Everything else may be removed (files only). */
export const selectToKeep = (names: string[]): Set<string> => {
  const dated = names.map((n) => ({ n, d: dateFromName(n) })).filter((x): x is { n: string; d: Date } => !!x.d).sort((a, b) => b.d.getTime() - a.d.getTime());
  const keep = new Set<string>(dated.slice(0, 3).map((x) => x.n));
  const days = new Set<string>(), weeks = new Set<string>();
  for (const { n, d } of dated) {
    const day = d.toISOString().slice(0, 10);
    if (!days.has(day) && days.size < 14) { days.add(day); keep.add(n); continue; }
    const wk = `${d.getUTCFullYear()}-${Math.floor((d.getTime() / 86400000 + 3) / 7)}`; // 7-day buckets
    if (!weeks.has(wk) && weeks.size < 8 && !days.has(day)) { weeks.add(wk); keep.add(n); }
  }
  // unrecognised names are never removed
  for (const n of names) if (!dateFromName(n)) keep.add(n);
  return keep;
};

export const applyRetention = async (store: DurableStore | null, localDir: string) => {
  let removed = 0;
  if (fs.existsSync(localDir)) {
    const names = fs.readdirSync(localDir).filter((n) => n.startsWith(BACKUP_PREFIX));
    const keep = selectToKeep(names);
    for (const n of names) if (!keep.has(n)) { try { fs.unlinkSync(path.join(localDir, n)); removed++; } catch { /* leave it */ } }
  }
  if (store) {
    const names = (await store.listBackups()).map((b) => b.name).filter((n) => n.startsWith(BACKUP_PREFIX));
    const keep = selectToKeep(names);
    for (const n of names) if (!keep.has(n)) { await store.deleteBackup(n); removed++; }
  }
  return removed;
};

export const listLocalBackups = (localDir: string) =>
  fs.existsSync(localDir)
    ? fs.readdirSync(localDir).filter((n) => n.startsWith(BACKUP_PREFIX)).sort().reverse().map((n) => ({ name: n, size: fs.statSync(path.join(localDir, n)).size }))
    : [];
