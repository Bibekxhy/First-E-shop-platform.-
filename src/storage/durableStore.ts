import fs from 'node:fs';
import path from 'node:path';

/**
 * Crash-safe JSON files for the shop's data.
 *
 * - Every write goes to a temp file, is fsync'ed to the disk, the previous good file is kept as "<file>.bak",
 *   and only then is the temp file renamed over the real one. A power cut / restart / kill in the middle can
 *   never leave a half-written file.
 * - Reading falls back from "<file>" to "<file>.bak". A file that exists but cannot be read is moved aside as
 *   "<file>.corrupt-<time>" (never deleted, never silently overwritten with an empty shop).
 */

export interface ReadResult<T> {
  data: T | null;
  source: 'file' | 'backup' | 'none';
  /** the main file existed but could not be read (it was moved aside) */
  corruptMovedTo?: string;
}

const tryParse = (file: string): any | undefined => {
  try {
    if (!fs.existsSync(file)) return undefined;
    const text = fs.readFileSync(file, 'utf8');
    if (!text.trim()) return undefined;
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const tryParseAsync = async (file: string): Promise<any | undefined> => {
  try {
    const text = await fs.promises.readFile(file, 'utf8');
    if (!text.trim()) return undefined;
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export function readJsonDurable<T = any>(file: string, accept: (d: any) => boolean = (d) => d && typeof d === 'object'): ReadResult<T> {
  const main = tryParse(file);
  if (main !== undefined && accept(main)) return { data: main as T, source: 'file' };

  let corruptMovedTo: string | undefined;
  if (fs.existsSync(file)) {
    try {
      corruptMovedTo = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      fs.renameSync(file, corruptMovedTo);
    } catch {
      corruptMovedTo = undefined;
    }
  }
  const bak = tryParse(file + '.bak');
  if (bak !== undefined && accept(bak)) return { data: bak as T, source: 'backup', corruptMovedTo };
  return { data: null, source: 'none', corruptMovedTo };
}

let tmpWriteSeq = 0;
const nextTmpPath = (file: string): string => `${file}.${process.pid}.${++tmpWriteSeq}.tmp`;

/** Writes JSON safely. Throws if the data could not be written (the caller must report that, never pretend it was saved). */
export function writeJsonDurable(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = nextTmpPath(file);
  const json = JSON.stringify(data);
  try {
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, json);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // keep the last good file as .bak (only if it is itself readable, so a bad file never replaces a good backup)
    if (fs.existsSync(file) && tryParse(file) !== undefined) {
      try { fs.copyFileSync(file, file + '.bak'); } catch { /* best effort */ }
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* ignore cleanup error */ }
    throw err;
  }
}

/** Async non-blocking crash-safe JSON writer: preserves tmp + fsync + .bak verification + atomic rename without stalling the event loop. */
export async function writeJsonDurableAsync(file: string, data: unknown): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = nextTmpPath(file);
  const json = JSON.stringify(data);
  try {
    const fh = await fs.promises.open(tmp, 'w');
    try {
      await fh.writeFile(json, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    if ((await tryParseAsync(file)) !== undefined) {
      try { await fs.promises.copyFile(file, file + '.bak'); } catch { /* best effort */ }
    }
    await fs.promises.rename(tmp, file);
  } catch (err) {
    try { await fs.promises.unlink(tmp); } catch { /* ignore cleanup error */ }
    throw err;
  }
}

/** One dated copy per day (kept `keep` days) so an accidental mistake can be rolled back. Best effort, never throws. */
export function dailySnapshot(dir: string, prefix: string, data: unknown, keep = 30, now = new Date()): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const day = now.toISOString().slice(0, 10);
    const file = path.join(dir, `${prefix}-${day}.json`);
    // overwrite today's copy at most once a minute (the data changes often)
    try {
      if (Date.now() - fs.statSync(file).mtimeMs < 60_000) return;
    } catch { /* no file yet */ }
    fs.writeFileSync(file, JSON.stringify(data));
    const old = fs.readdirSync(dir).filter((f) => f.startsWith(prefix + '-') && f.endsWith('.json')).sort();
    for (const f of old.slice(0, Math.max(0, old.length - keep))) {
      try { fs.unlinkSync(path.join(dir, f)); } catch { /* ignore */ }
    }
  } catch { /* best effort */ }
}

/** Non-blocking async daily snapshot helper (throttled at most once per minute). Best effort, never throws. */
export async function dailySnapshotAsync(dir: string, prefix: string, data: unknown, keep = 30, now = new Date()): Promise<void> {
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    const day = now.toISOString().slice(0, 10);
    const file = path.join(dir, `${prefix}-${day}.json`);
    try {
      const st = await fs.promises.stat(file);
      if (Date.now() - st.mtimeMs < 60_000) return;
    } catch { /* no file yet */ }
    await fs.promises.writeFile(file, JSON.stringify(data), 'utf8');
    const old = (await fs.promises.readdir(dir)).filter((f) => f.startsWith(prefix + '-') && f.endsWith('.json')).sort();
    for (const f of old.slice(0, Math.max(0, old.length - keep))) {
      try { await fs.promises.unlink(path.join(dir, f)); } catch { /* ignore */ }
    }
  } catch { /* best effort */ }
}

export interface CriticalData {
  customers: any[];
  orders: any[];
  savedAt?: string;
}

/**
 * Combines the main shop file with the small "critical" file (customers + orders).
 * - customers: union by customer number (a customer present in either file is kept; main file wins on conflicts)
 * - orders: taken from the critical file only when the main file lost them completely (fresh / corrupt main file),
 *   so orders that were removed on purpose (24h expiry) are never brought back.
 */
export function mergeCritical(
  mainCustomers: any[] | undefined,
  mainOrders: any[] | undefined,
  mainWasLoaded: boolean,
  critical: CriticalData | null
): { customers: any[]; orders: any[]; restoredCustomers: number; restoredOrders: number } {
  const customers = Array.isArray(mainCustomers) ? [...mainCustomers] : [];
  let orders = Array.isArray(mainOrders) ? [...mainOrders] : [];
  let restoredCustomers = 0;
  let restoredOrders = 0;
  if (critical) {
    const have = new Set(customers.map((c) => c?.customerNumber));
    const havePhone = new Set(customers.map((c) => String(c?.phone || '').replace(/\D/g, '').slice(-10)));
    for (const c of critical.customers || []) {
      if (!c?.customerNumber || have.has(c.customerNumber)) continue;
      const ph = String(c.phone || '').replace(/\D/g, '').slice(-10);
      if (ph && havePhone.has(ph)) continue;
      customers.push(c);
      have.add(c.customerNumber);
      restoredCustomers++;
    }
    if (!mainWasLoaded) {
      orders = [...(critical.orders || [])];
      restoredOrders = orders.length;
    }
  }
  return { customers, orders, restoredCustomers, restoredOrders };
}
