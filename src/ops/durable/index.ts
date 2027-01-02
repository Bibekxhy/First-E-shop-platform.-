// Operations: durable copy, backups, data checks and the approval-gated restore. Wired into server.ts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, RequestHandler } from 'express';
import type { DurableStore } from './types';
import { createMirror, assembleDocs, type MirrorState } from './mirror';
import { createFirestoreStore, loadFirebaseConfig } from './firestoreStore';
import { createFileStore } from './fileStore';
import { createSupabaseDurableStore } from './supabaseStore';
import { cleanEnvVal, isSupabaseAccessTokenInvalid, isSupabaseAuthInvalid, isSupabaseConfigured } from '../../db/supabaseAdmin';
import { recordOpsStorageMetricInSupabase } from '../../db/supabaseRepo';
import { encodeBackup, decodeBackup, verifyBackup, applyRetention, listLocalBackups, BACKUP_PREFIX } from '../backups';
import { scanData, growthAlert } from '../guardian';
import { storageSummary } from '../metrics';
import { recordError } from '../errorLog';
import { cleanupTemp } from '../recovery';
import { mergeFeedback } from '../../server/feedback.ts';
import type { Check } from '../health';
import { createKeysBackup } from './keysBackup';
import { createProfilePhotoCloud, type LocalProfilePhotos } from './profilePhotos';
import {
  resolvePersistenceTopology,
  summarizeActiveTopology,
  type ActivePersistenceTopology
} from './persistenceTopology';

export interface DurableDeps {
  dataDir: string;
  imgDir: string;
  /** the customers' profile photos on this server (kept in the cloud copy too, so a wipe does not lose them) */
  profilePhotos?: LocalProfilePhotos;
  getShared: () => MirrorState;                  // the live object (restore adds to it, then flushData saves it)
  flushData: () => boolean;
  requireOwner: RequestHandler;
  readCredentials: () => any | null;             // hashes only
  credentialsAreDefault: () => boolean;
  restoreCredentials?: (c: any) => void;
  /** the Gmail login connected in Owner Hub (a saved address + App Password) exists on this server right now */
  hasMailLogin?: () => boolean;
  /** puts back ONLY the saved Gmail login (never touches the owner/manager login); called only when none is saved here */
  restoreMailLogin?: (c: { mailUser: string; mailAppPassword: string }) => void;
  onOrdersChanged?: () => void;
  /** the running server reads the login-key files again (after a restore from the keys backup) */
  reloadKeys?: () => void;
  jobsAllowed?: () => boolean;                   // false while crash-loop safe mode is on
  /** Returns false while primary Supabase hydration is still in flight so bundled local workspace files are never pushed to cloud before live state loads. */
  isPrimaryHydrated?: () => boolean;
  retryFailedEmails?: () => number;
  autoRestoreWhenEmpty?: boolean;                // OPS_AUTO_RESTORE_EMPTY (default off: a restore needs the owner's approval)
  store?: DurableStore;                          // tests inject the in-memory store
}

const phoneKey = (p: any) => String(p || '').replace(/\D/g, '').slice(-10);

/** Adds what is missing. Never overwrites, never deletes. Same rules as the "restore people" button. */
export const mergeAdditive = (live: MirrorState, from: { customers: any[]; orders: any[] }) => {
  const haveNum = new Set(live.customers.map((c) => c?.customerNumber));
  const havePhone = new Set(live.customers.map((c) => phoneKey(c?.phone)).filter(Boolean));
  const haveUser = new Set(live.customers.map((c) => String(c?.username || '').toLowerCase()).filter(Boolean));
  const addC: any[] = [];
  for (const c of from.customers) {
    if (!c || typeof c !== 'object' || !c.customerNumber || haveNum.has(c.customerNumber)) continue;
    const ph = phoneKey(c.phone), un = String(c.username || '').toLowerCase();
    if ((ph && havePhone.has(ph)) || (un && haveUser.has(un))) continue;
    addC.push(c); haveNum.add(c.customerNumber); if (ph) havePhone.add(ph); if (un) haveUser.add(un);
  }
  const haveOrd = new Set(live.orders.map((o) => o?.id));
  const addO: any[] = [];
  for (const o of from.orders) { if (!o || typeof o !== 'object' || !o.id || haveOrd.has(o.id)) continue; addO.push(o); haveOrd.add(o.id); }
  return { addC, addO };
};

/** Add-only catalog merge: keeps all local groups/items and brings back any missing groups/items from the cloud copy. */
const mergeCatalogAdditive = (liveGroups: any[] | null | undefined, cloudGroups: any[] | null | undefined, preferCloudOnReset = false): { groups: any[]; addedGroups: number; addedItems: number } => {
  const local = Array.isArray(liveGroups) ? liveGroups.map((g) => ({ ...g, items: Array.isArray(g?.items) ? [...g.items] : [] })) : [];
  const cloud = Array.isArray(cloudGroups) ? cloudGroups.map((g) => ({ ...g, items: Array.isArray(g?.items) ? [...g.items] : [] })) : [];
  if (!cloud.length) return { groups: local, addedGroups: 0, addedItems: 0 };
  if (!local.length || preferCloudOnReset) {
    const out = cloud.map((g) => ({ ...g, items: [...g.items] }));
    const byG = new Map(out.map((g: any) => [String(g?.id || ''), g]));
    for (const lg of local) {
      const lid = String(lg?.id || '');
      if (!lid || !byG.has(lid)) { out.push(lg); continue; }
      const target = byG.get(lid);
      const haveItem = new Set((target.items || []).map((it: any) => String(it?.id || '')));
      for (const it of lg.items || []) {
        const iid = String(it?.id || '');
        if (!iid || !haveItem.has(iid)) { target.items.push(it); if (iid) haveItem.add(iid); }
      }
    }
    return { groups: out, addedGroups: Math.max(0, out.length - local.length), addedItems: 0 };
  }
  const byG = new Map(local.map((g: any) => [String(g?.id || ''), g]));
  let addedGroups = 0, addedItems = 0;
  for (const cg of cloud) {
    const cid = String(cg?.id || '');
    if (!cid || !byG.has(cid)) {
      local.push(cg);
      if (cid) byG.set(cid, cg);
      addedGroups++;
      addedItems += (cg.items || []).length;
      continue;
    }
    const lg = byG.get(cid);
    const haveItem = new Set((lg.items || []).map((it: any) => String(it?.id || '')));
    for (const ci of cg.items || []) {
      const iid = String(ci?.id || '');
      if (!iid || !haveItem.has(iid)) {
        lg.items.push(ci);
        if (iid) haveItem.add(iid);
        addedItems++;
      }
    }
  }
  return { groups: local, addedGroups, addedItems };
};

export const createDurable = async (deps: DurableDeps) => {
  const opsDir = path.join(deps.dataDir, 'ops');
  const localBackups = path.join(deps.dataDir, 'backups', 'ops');
  const historyFile = path.join(opsDir, 'recovery-history.jsonl');
  const growthFile = path.join(opsDir, 'storage-growth.json');
  fs.mkdirSync(opsDir, { recursive: true });
  const history = (action: string, detail: string, by = 'system') => {
    try { fs.appendFileSync(historyFile, JSON.stringify({ t: new Date().toISOString(), action, detail, by }) + '\n'); } catch { /* best effort */ }
  };
  const readHistory = (n = 30) => {
    try { return fs.readFileSync(historyFile, 'utf8').trim().split('\n').slice(-n).reverse().map((l) => JSON.parse(l)); } catch { return []; }
  };

  let store: DurableStore | null = deps.store || null;
  let startError: string | null = null;
  let supabaseFallbackNote: string | null = null;
  const supabaseAvailable =
    !isSupabaseAuthInvalid() &&
    Boolean(isSupabaseConfigured() || (cleanEnvVal(process.env.SUPABASE_ACCESS_TOKEN) && !isSupabaseAccessTokenInvalid()));
  const firestoreAvailable = Boolean(loadFirebaseConfig());
  const topologyPlan = resolvePersistenceTopology({
    dataDir: deps.dataDir,
    supabaseAvailable,
    firestoreAvailable
  });

  if (!store) {
    for (const candidate of topologyPlan.candidateOrder) {
      if (store) break;
      if (candidate === 'supabase') {
        if (!supabaseAvailable) {
          startError = 'OPS_DURABLE_BACKEND=supabase requested, but SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not configured.';
          continue;
        }
        const r = await createSupabaseDurableStore();
        store = r.store || null;
        if (r.error) {
          startError = r.error;
          supabaseFallbackNote = r.error;
        }
      } else if (candidate === 'firestore') {
        if (!firestoreAvailable) {
          startError = 'OPS_DURABLE_BACKEND=firestore requested, but FIREBASE_SERVICE_ACCOUNT is not configured.';
          continue;
        }
        const r = await createFirestoreStore();
        if (r.store) {
          store = r.store;
          startError = null;
        } else if (r.error) {
          startError = r.error;
        }
      } else if (candidate === 'file') {
        if (topologyPlan.fileDirError) {
          startError = 'OPS_DURABLE_DIR is not usable: ' + topologyPlan.fileDirError;
          continue;
        }
        if (!topologyPlan.fileDirResolved) {
          startError = 'OPS_DURABLE_BACKEND=file requested, but OPS_DURABLE_DIR is not set.';
          continue;
        }
        try {
          store = createFileStore(topologyPlan.fileDirResolved);
          startError = null;
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          startError = 'OPS_DURABLE_DIR is not usable: ' + msg.slice(0, 100);
        }
      }
    }
  }
  if (store && supabaseFallbackNote) {
    console.warn(`[ops/durable] Supabase unavailable (${supabaseFallbackNote}); using ${store.name} cloud store.`);
  } else if (!store && startError) {
    if (isSupabaseAuthInvalid() || (!isSupabaseConfigured() && isSupabaseAccessTokenInvalid())) {
      console.warn(`[ops/durable] ${startError}`);
    } else {
      recordError('process', new Error(startError), 'durable-start');
    }
  }
  const activeTopology: ActivePersistenceTopology = summarizeActiveTopology(topologyPlan, store?.name || null);
  if (store && supabaseFallbackNote) {
    activeTopology.warnings.push(`Primary backend Supabase unavailable (${supabaseFallbackNote}); using ${store.name} cloud mirror.`);
  }
  const configured = !!store;
  const mirror = store ? createMirror({ store, imgDir: deps.imgDir, log: (m) => console.warn(m) }) : null;
  const snapshot = (): MirrorState => ({ ...deps.getShared(), credentials: deps.readCredentials() });
  const profileCloud = store && deps.profilePhotos ? createProfilePhotoCloud({ store, photos: deps.profilePhotos, log: (m) => console.warn(m) }) : null;

  let lastBackup: { name: string; at: string; counts: any; verified: boolean | null } | null = null;
  let lastScan: ReturnType<typeof scanData> | null = null;
  let lastGrowthAlert: string | null = null;
  try { const l = listLocalBackups(localBackups)[0]; if (l) lastBackup = { name: l.name, at: fs.statSync(path.join(localBackups, l.name)).mtime.toISOString(), counts: null, verified: null }; } catch { /* none yet */ }

  const isHydrationReady = () => (deps.isPrimaryHydrated ? deps.isPrimaryHydrated() : true);
  const runSync = async (force = false) => {
    if (!mirror) return { ok: false, wrote: 0, error: 'durable store not configured' };
    if (!isHydrationReady()) return { ok: false, wrote: 0, error: 'waiting for live database hydration before syncing cloud mirror' };
    return mirror.sync(snapshot(), force);
  };

  // Push right now (not in 5 minutes): used the moment a login changes or a customer registers, so a host restart seconds later cannot lose it.
  let pushing: Promise<any> | null = null; let pushAgain = false;
  const pushNow = (why: string): Promise<{ ok: boolean; note: string }> => {
    if (!mirror || !store || process.env.OPS_DURABLE_DISABLE === '1') return Promise.resolve({ ok: false, note: 'no cloud copy' });
    if (!isHydrationReady()) return Promise.resolve({ ok: false, note: 'skipped push before live database hydration finished' });
    if (pushing) { pushAgain = true; return pushing; }
    pushing = (async () => {
      let last = 'not tried';
      try {
        do {
          pushAgain = false;
          for (let i = 0; i < 4; i++) {
            const r: any = await runSync(true);
            if (r.ok) {
              const cr = deps.readCredentials();
              const proof = cr ? await store!.getDoc('meta', 'credentials') : true;     // read it back: is the login really in the cloud?
              if (proof) { last = 'saved in the cloud'; history('push.now', `${why}: ${last}`, 'login-guard'); break; }
              last = 'sync ran but the login is not in the cloud yet';
            } else last = String(r.error || 'sync failed').slice(0, 100);
            await new Promise((res) => setTimeout(res, 3000));
          }
        } while (pushAgain);
      } catch (e: any) { last = String(e?.message || e).slice(0, 100); }
      finally { pushing = null; }
      if (last !== 'saved in the cloud') history('push.now', `${why}: FAILED (${last})`, 'login-guard');
      return { ok: last === 'saved in the cloud', note: last };
    })();
    return pushing;
  };

  // Restore drill: take the newest backup FROM THE CLOUD (not the local file), unpack it in a temp folder and compare it with the live shop.
  let lastDrill: { at: string; ok: boolean; name: string | null; note: string } | null = (() => { try { const h = readHistory(400).find((x: any) => x.action === 'drill.restore'); return h ? { at: h.t, ok: /^OK/.test(h.detail), name: null, note: String(h.detail).slice(0, 160) } : null; } catch { return null; } })();
  const drillRestore = async (by = 'restore-drill') => {
    if (!store) throw new Error('no cloud copy to test');
    const list = (await store.listBackups()).sort((a: any, b: any) => String(b.name).localeCompare(String(a.name)));
    const newest = list[0];
    const done = (ok: boolean, name: string | null, note: string, checks: any[] = []) => { lastDrill = { at: new Date().toISOString(), ok, name, note }; history('drill.restore', `${ok ? 'OK' : 'FAILED'} ${name || ''} ${note}`.slice(0, 300), by); return { ok, name, note, checks }; };
    if (!newest) return done(false, null, 'There is no backup in the cloud yet.');
    const data = await store.getBackup(newest.name);
    if (!data) return done(false, newest.name, 'The newest cloud backup could not be downloaded.');
    const v = verifyBackup(data);
    if (!v.ok) return done(false, newest.name, 'The cloud backup failed its test restore: ' + v.checks.filter((c: any) => !c.ok).map((c: any) => c.name).join(', '), v.checks);
    const live = deps.getShared(); const m: any = (v as any).manifest?.counts || {};
    const notes: string[] = [];
    if ((m.customers ?? 0) + 5 < live.customers.length) notes.push(`the backup has ${m.customers} customers, the shop has ${live.customers.length} (newer customers are not in it yet)`);
    return done(true, newest.name, `Unpacked and checked ${newest.name}: ${m.customers} customers, ${m.groups} groups, ${m.orders} orders. All checks passed${notes.length ? '; note: ' + notes.join('; ') : ''}.`, v.checks);
  };
  const runBackup = async (by = 'system') => {
    const st = deps.getShared();
    const b = encodeBackup(st, deps.readCredentials());
    fs.mkdirSync(localBackups, { recursive: true });
    fs.writeFileSync(path.join(localBackups, b.name), b.data);
    let cloud = false;
    if (store) { try { await store.putBackup(b.name, b.data); cloud = true; } catch (e: any) { history('backup.cloud-failed', String(e?.message || e).slice(0, 120), by); } }
    const v = verifyBackup(b.data);
    lastBackup = { name: b.name, at: b.manifest.createdAt, counts: b.manifest.counts, verified: v.ok };
    let removed = 0;
    try { removed = await applyRetention(store, localBackups); } catch { /* retention is best effort */ }
    history('backup.create', `${b.name} customers=${b.manifest.counts.customers} orders=${b.manifest.counts.orders} cloud=${cloud} verified=${v.ok} oldFilesRemoved=${removed}`, by);
    return { name: b.name, counts: b.manifest.counts, savedToCloud: cloud, verified: v.ok, checks: v.checks, oldBackupFilesRemoved: removed };
  };

  const runScan = () => { const st = deps.getShared(); lastScan = scanData(st); return lastScan; };

  const sampleGrowth = () => {
    try {
      const summary = storageSummary(deps.dataDir);
      const bytes = summary.bytes;
      let hist: Array<{ t: number; bytes: number }> = [];
      try { hist = JSON.parse(fs.readFileSync(growthFile, 'utf8')); } catch { /* first sample */ }
      lastGrowthAlert = growthAlert(hist, bytes);
      const now = Date.now();
      hist.push({ t: now, bytes });
      hist = hist.filter((h) => h.t > now - 8 * 86400000).slice(-200);
      fs.writeFileSync(growthFile, JSON.stringify(hist));
      if (isSupabaseConfigured()) {
        void recordOpsStorageMetricInSupabase({
          id: 'latest_growth',
          recordedAt: new Date(now).toISOString(),
          metrics: { bytes, files: summary.files, byFolder: summary.byFolder, alert: lastGrowthAlert }
        }).catch(() => {});
      }
      if (lastGrowthAlert) recordError('process', new Error('Storage growth: ' + lastGrowthAlert), 'storage-growth');
    } catch { /* best effort */ }
  };

  const lastBackupAgeH = () => (lastBackup ? (Date.now() - new Date(lastBackup.at).getTime()) / 3600000 : null);

  const catalogReplaceable = (live: MirrorState, cloud: MirrorState) =>
    Array.isArray(cloud.groups) && cloud.groups.length > 0 &&
    ((live.groups === null && (live.gv || 0) === 0) || (cloud.gv || 0) > (live.gv || 0));
  const settingsReplaceable = (live: MirrorState, cloud: MirrorState) => !!cloud.settings && (!live.settings || cloud.sv > live.sv);

  /** What a restore would change. Reads only. */
  const restorePreview = async () => {
    if (!store || !mirror) return { ok: false, error: 'durable store not configured' };
    const cloud = await mirror.pull();
    return { ...previewFrom(deps.getShared(), cloud), cloudEmpty: cloud.empty, source: 'cloud copy' };
  };

  /** Applies a restore SOURCE (the cloud copy or a backup file) to the live shop. Adds missing people/orders; replaces catalog/settings/credentials only when this shop's are older/default. */
  const applyRestore = async (cloud: MirrorState, opts: { includeCatalog?: boolean; includeCredentials?: boolean }, by: string, label: string) => {
    const live = deps.getShared();
    const prev = { c: live.customers, o: live.orders, g: live.groups, s: live.settings, gv: live.gv, sv: live.sv, ov: live.ov };
    const m = mergeAdditive(live, cloud);
    live.customers = [...live.customers, ...m.addC];
    live.orders = [...live.orders, ...m.addO];
    if (m.addO.length) live.ov++;
    // waiting customer messages: added back only when this shop has none (a reset shop); never replaces newer ones
    const liveAny: any = live;
    // customer reviews: any the live shop does not have are added back (one per customer per product, never duplicated)
    if (Array.isArray((cloud as any).feedback) && (cloud as any).feedback.length) { liveAny.feedback = [...(Array.isArray(liveAny.feedback) ? liveAny.feedback : [])]; mergeFeedback(liveAny.feedback, (cloud as any).feedback); }
    // sales of deleted orders: lines the live shop does not have are added back (never removed, never counted twice)
    if (Array.isArray((cloud as any).salesLedger) && (cloud as any).salesLedger.length) { const have = new Set((Array.isArray(liveAny.salesLedger) ? liveAny.salesLedger : []).map((x: any) => x?.id)); liveAny.salesLedger = [...(Array.isArray(liveAny.salesLedger) ? liveAny.salesLedger : []), ...(cloud as any).salesLedger.filter((x: any) => x?.id && !have.has(x.id))]; }
    if (Array.isArray((cloud as any).reports) && (cloud as any).reports.length && !(Array.isArray(liveAny.reports) && liveAny.reports.length)) liveAny.reports = (cloud as any).reports.filter((r: any) => Date.now() - new Date(r?.createdAt).getTime() < 24 * 3600000);
    if (Array.isArray((cloud as any).messages) && (cloud as any).messages.length && !(Array.isArray(liveAny.messages) && liveAny.messages.length)) { liveAny.messages = (cloud as any).messages.filter((m: any) => Date.now() - new Date(m?.createdAt).getTime() < 7 * 86400000); liveAny.mv = Math.max(Number(liveAny.mv) || 0, Number((cloud as any).mv) || 0) + 1; }
    if (Array.isArray((cloud as any).promos) && (cloud as any).promos.length) {
      const existingPromos = Array.isArray(liveAny.promos) ? [...liveAny.promos] : [];
      const seenCodes = new Set(existingPromos.map((p: any) => String(p?.code || '').toUpperCase()).filter(Boolean));
      const seenIds = new Set(existingPromos.map((p: any) => String(p?.id || '')).filter(Boolean));
      for (const cp of (cloud as any).promos) {
        if (!cp || !cp.code) continue;
        const codeKey = String(cp.code).toUpperCase();
        if (seenIds.has(String(cp.id)) || seenCodes.has(codeKey)) continue;
        existingPromos.push(cp);
        seenIds.add(String(cp.id));
        seenCodes.add(codeKey);
      }
      liveAny.promos = existingPromos;
      liveAny.pv = Math.max(Number(liveAny.pv) || 0, Number((cloud as any).pv) || 0) + 1;
    }
    let catalog = false, creds = false, settingsRestored = false;
    // the catalog / settings come back only when this shop's copy is OLDER than the source (a reset shop) or empty: a newer local copy is never replaced
    if (opts.includeCatalog && catalogReplaceable(live, cloud)) { live.groups = cloud.groups; live.gv = Math.max(live.gv, cloud.gv) + 1; catalog = true; }
    if (opts.includeCatalog && settingsReplaceable(live, cloud)) {
      const keep: any = {};
      for (const k of ['ownerPasswordHash', 'servicePasskeyHash', 'ownerId', 'serviceId']) if (live.settings && live.settings[k] !== undefined) keep[k] = live.settings[k];
      live.settings = { ...cloud.settings, ...keep }; live.sv = Math.max(live.sv, cloud.sv) + 1; settingsRestored = true;
    }
    if (!deps.flushData()) {
      live.customers = prev.c; live.orders = prev.o; live.groups = prev.g; live.settings = prev.s; live.gv = prev.gv; live.sv = prev.sv; live.ov = prev.ov;
      history('restore.failed', `${label}: could not save to disk, nothing changed`, by);
      return { ok: false, error: 'Could not save to disk. Nothing was changed.' };
    }
    if (opts.includeCredentials && deps.credentialsAreDefault() && cloud.credentials && deps.restoreCredentials) {
      try { deps.restoreCredentials(cloud.credentials); creds = true; } catch (e: any) { history('restore.credentials-failed', String(e?.message || e).slice(0, 100), by); }
    }
    // photos that are missing on this disk (they live in the cloud store, not in backup files)
    let photos = 0;
    if (store) {
      try {
        fs.mkdirSync(deps.imgDir, { recursive: true });
        for (const n of await store.listFiles()) {
          if (n.startsWith('profile-')) continue; // customers' profile photos are brought back by their own job, into their own folder
          const f = path.join(deps.imgDir, n);
          if (!fs.existsSync(f)) { const b = await store.getFile(n); if (b) { fs.writeFileSync(f + '.tmp', b); fs.renameSync(f + '.tmp', f); photos++; } }
        }
      } catch { /* photos are best effort */ }
    }
    if (m.addO.length) deps.onOrdersChanged?.();
    mirror?.recheck();
    lossCheck = null;
    history('restore.production', `from ${label}: customers+${m.addC.length} orders+${m.addO.length} catalog=${catalog} settings=${settingsRestored} credentials=${creds} photos+${photos}`, by);
    return { ok: true, source: label, customersAdded: m.addC.length, ordersAdded: m.addO.length, catalogRestored: catalog, settingsRestored, credentialsRestored: creds, photosRestored: photos };
  };

  /** SAFE action: reconciles a paused cloud sync by backing up locally, merging cloud data additively, advancing stale version counters, releasing the pause, and syncing cleanly. */
  const reconcilePausedSync = async (by = 'cloud-sync-repair'): Promise<{ ok: boolean; wrote: number; error?: string; customersAdded?: number; ordersAdded?: number; itemsAdded?: number }> => {
    if (!store || !mirror) return { ok: false, wrote: 0, error: 'durable store not configured' };
    if (!isHydrationReady()) return { ok: false, wrote: 0, error: 'waiting for live database hydration before reconciling cloud mirror' };
    const st = mirror.status();
    const live = deps.getShared();
    const [cloud, verDoc] = await Promise.all([mirror.pull(), store.getDoc('meta', 'versions').catch(() => null)]);
    const cloudVer = verDoc ? (() => { try { return JSON.parse(verDoc.json); } catch { return {}; } })() : {};
    const behindVersions = (cloudVer.gv || 0) > (live.gv || 0) || (cloudVer.sv || 0) > (live.sv || 0) || (cloud.gv || 0) > (live.gv || 0) || (cloud.sv || 0) > (live.sv || 0);
    if (!st.pausedReason && !behindVersions) return runSync(true);

    try { await runBackup('pre-reconcile'); } catch { /* local backup is best effort before merging */ }
    const prev = { c: live.customers, o: live.orders, g: live.groups, s: live.settings, gv: live.gv, sv: live.sv, ov: live.ov };
    const wasEmpty = live.customers.length === 0 && live.orders.length === 0 && (cloud.customers.length > 0 || cloud.orders.length > 0);
    const m = mergeAdditive(live, cloud);
    live.customers = [...live.customers, ...m.addC];
    live.orders = [...live.orders, ...m.addO];
    const prevFeedback = (live as any).feedback;
    if (Array.isArray((cloud as any).feedback) && (cloud as any).feedback.length) { (live as any).feedback = [...(Array.isArray(prevFeedback) ? prevFeedback : [])]; mergeFeedback((live as any).feedback, (cloud as any).feedback); }

    const liveWasUnset = live.groups === null && (live.gv || 0) === 0;
    const cloudCatalogNewer = (cloud.gv || 0) > (live.gv || 0) || (cloudVer.gv || 0) > (live.gv || 0);
    let cat = { groups: Array.isArray(live.groups) ? live.groups : [], addedGroups: 0, addedItems: 0 };
    if (cloudCatalogNewer && Array.isArray(cloud.groups)) {
      // Cloud catalog is newer than local snapshot: trust cloud catalog directly (including deletions / empty catalog).
      live.groups = cloud.groups;
      cat = { groups: cloud.groups, addedGroups: 0, addedItems: 0 };
    } else if (liveWasUnset && Array.isArray(cloud.groups)) {
      cat = mergeCatalogAdditive(live.groups, cloud.groups, true);
      live.groups = cat.groups;
    }

    if (cloud.settings && typeof cloud.settings === 'object') {
      const cloudSettingsNewer = (cloud.sv || 0) > (live.sv || 0) || (cloudVer.sv || 0) > (live.sv || 0);
      if (!live.settings || cloudSettingsNewer || wasEmpty) {
        const keep: any = {};
        if (live.settings) {
          for (const k of ['ownerPasswordHash', 'servicePasskeyHash', 'ownerId', 'serviceId', 'recoveryEmail']) {
            if ((!cloud.settings[k] || cloud.settings[k] === '') && live.settings[k] !== undefined && live.settings[k] !== '') {
              keep[k] = live.settings[k];
            }
          }
        }
        // Live cloud settings take precedence over stale bundled local values
        live.settings = { ...(live.settings || {}), ...cloud.settings, ...keep };
      } else {
        const merged: any = { ...live.settings };
        for (const [k, v] of Object.entries(cloud.settings)) {
          if (merged[k] === undefined || merged[k] === null || merged[k] === '') merged[k] = v;
        }
        live.settings = merged;
      }
    }

    live.gv = Math.max(live.gv || 0, cloud.gv || 0, cloudVer.gv || 0) + 1;
    live.sv = Math.max(live.sv || 0, cloud.sv || 0, cloudVer.sv || 0) + 1;
    live.ov = Math.max(live.ov || 0, cloud.ov || 0, cloudVer.ov || 0) + 1;

    if (!deps.flushData()) {
      live.customers = prev.c; live.orders = prev.o; live.groups = prev.g; live.settings = prev.s; (live as any).feedback = prevFeedback;
      live.gv = prev.gv; live.sv = prev.sv; live.ov = prev.ov;
      history('mirror.reconcile-failed', 'could not flush reconciled data to disk', by);
      return { ok: false, wrote: 0, error: 'Could not save reconciled data to disk.' };
    }
    if (deps.credentialsAreDefault() && cloud.credentials && deps.restoreCredentials) {
      try { deps.restoreCredentials(cloud.credentials); } catch { /* best effort */ }
    }
    if (m.addO.length) deps.onOrdersChanged?.();
    lossCheck = null;
    mirror.release();
    mirror.forgetHashes();
    const syncRes = await runSync(true);
    try { await healPhotos(); } catch { /* best effort */ }
    history('mirror.reconcile', `by=${by} customers+${m.addC.length} orders+${m.addO.length} groups+${cat.addedGroups} items+${cat.addedItems} gv=${live.gv} sv=${live.sv} ov=${live.ov} ok=${syncRes.ok}`, by);
    return { ...syncRes, customersAdded: m.addC.length, ordersAdded: m.addO.length, itemsAdded: cat.addedItems };
  };

  /** APPROVAL action. Restore from the cloud copy. The owner approves with a click and an on-screen confirmation. */
  const restoreApproved = async (opts: { includeCatalog?: boolean; includeCredentials?: boolean }, by: string) => {
    if (!store || !mirror) return { ok: false, error: 'durable store not configured' };
    const cloud = await mirror.pull();
    if (cloud.empty) return { ok: false, error: 'The cloud copy is empty. Nothing to restore.' };
    return applyRestore(cloud, opts, by, 'cloud copy');
  };

  const BACKUP_NAME = /^ops-backup-\d{8}-\d{6}\.json\.gz$/;
  /** Reads a backup file (this server's disk first, then the cloud) and checks its checksum. */
  const loadBackup = async (name: string): Promise<{ ok: true; state: MirrorState } | { ok: false; error: string }> => {
    if (!BACKUP_NAME.test(String(name))) return { ok: false, error: 'That is not a backup file name.' };
    let data: Buffer | null = null;
    try { const f = path.join(localBackups, name); if (fs.existsSync(f)) data = fs.readFileSync(f); } catch { /* try the cloud */ }
    if (!data && store) { try { data = await store.getBackup(name); } catch { /* reported below */ } }
    if (!data) return { ok: false, error: 'That backup file could not be found.' };
    const d = decodeBackup(data);
    if (!d.ok) return { ok: false, error: 'That backup cannot be used: ' + d.error };
    const b = d.body;
    return { ok: true, state: { gv: b.versions?.gv || 0, sv: b.versions?.sv || 0, ov: b.versions?.ov || 0, pv: b.versions?.pv || 0, customers: b.customers || [], orders: b.orders || [], promos: b.promos || [], groups: b.groups || null, settings: b.settings || null, credentials: b.credentials || null } };
  };

  /** APPROVAL action. Restore from a chosen backup file. Works even when no cloud store is set up. */
  const restoreFromBackup = async (name: string, opts: { includeCatalog?: boolean; includeCredentials?: boolean }, by: string) => {
    const b = await loadBackup(name);
    if (!b.ok) return b;
    return applyRestore(b.state, opts, by, 'backup ' + name);
  };

  const previewFrom = (live: MirrorState, cloud: MirrorState) => {
    const m = mergeAdditive(live, cloud);
    return { ok: true as const, willAddCustomers: m.addC.length, willAddOrders: m.addO.length, catalogReplaceable: catalogReplaceable(live, cloud), settingsReplaceable: settingsReplaceable(live, cloud), credentialsRestorable: deps.credentialsAreDefault() && !!cloud.credentials };
  };
  const previewBackup = async (name: string) => { const b = await loadBackup(name); return b.ok ? { ...previewFrom(deps.getShared(), b.state), source: 'backup ' + name } : b; };

  // ── a shop that starts empty while the cloud still has its customers/orders = the host probably wiped the disk ──
  let lossCheck: { checkedAt: string; suspected: boolean; cloudCustomers: number; cloudOrders: number; note: string } | null = null;
  let lossReported = false;
  const runLossCheck = async () => {
    if (!mirror) return null;
    const [cc, oc] = await Promise.all([store!.countDocs('customers'), store!.countDocs('orders')]); // counts only: cheap
    const live = deps.getShared();
    const empty = live.customers.length === 0 && live.orders.length === 0;
    const suspected = empty && (cc > 0 || oc > 0);
    lossCheck = { checkedAt: new Date().toISOString(), suspected, cloudCustomers: cc, cloudOrders: oc,
      note: suspected ? `This shop has no customers or orders, but the cloud copy has ${cc} customers and ${oc} orders. Preview and approve a restore in the Operations Center.` : 'No sign of data loss.' };
    if (suspected && !lossReported) { lossReported = true; recordError('process', new Error('Possible data loss: ' + lossCheck.note), 'data-loss-check'); history('loss.suspected', lossCheck.note); }
    if (suspected && deps.autoRestoreWhenEmpty) {
      const r = await restoreApproved({ includeCatalog: true, includeCredentials: true }, 'auto-restore (OPS_AUTO_RESTORE_EMPTY is on)');
      history('loss.auto-restore', JSON.stringify(r).slice(0, 200));
    }
    return lossCheck;
  };

  // ---- photos: every /api/img/<file> the shop refers to must exist on disk; missing ones are fetched back from the cloud ----
  const PHOTO_NAME = /^[a-f0-9]{40}\.(jpg|png|webp|gif)$/;
  let lastPhotoHeal: { at: string; referenced: number; missingBefore: number; restored: number; stillMissing: number; names: string[] } | null = null;
  const fetchPhoto = async (name: string): Promise<Buffer | null> => {
    if (!store || !PHOTO_NAME.test(name)) return null;
    try {
      const b = await store.getFile(name);
      if (!b || !b.length) return null;
      fs.mkdirSync(deps.imgDir, { recursive: true });
      const f = path.join(deps.imgDir, name);
      fs.writeFileSync(f + '.tmp', b); fs.renameSync(f + '.tmp', f);
      return b;
    } catch { return null; }
  };
  const deletePhotos = async (names: string[]): Promise<number> => {
    if (!store?.deleteFile || !names.length) return 0;
    let deleted = 0;
    for (const n of names) {
      if (!PHOTO_NAME.test(n)) continue;
      try { await store.deleteFile(n); deleted++; } catch { /* best effort */ }
    }
    return deleted;
  };
  const healPhotos = async () => {
    const live = deps.getShared() as any;
    const text = JSON.stringify([live.groups, live.settings, live.orders, live.customers]);
    const names = new Set<string>();
    for (const m of text.matchAll(/\/api\/img\/([a-f0-9]{40}\.(?:jpg|png|webp|gif))/g)) names.add(m[1]);
    const missing = [...names].filter((n) => { try { return fs.statSync(path.join(deps.imgDir, n)).size === 0; } catch { return true; } });
    let restored = 0;
    for (const n of missing) { if (await fetchPhoto(n)) restored++; }
    lastPhotoHeal = { at: new Date().toISOString(), referenced: names.size, missingBefore: missing.length, restored, stillMissing: missing.length - restored, names: missing.filter((n) => { try { return fs.statSync(path.join(deps.imgDir, n)).size === 0; } catch { return true; } }).slice(0, 20) };
    if (restored) history('photos.heal', `${restored} missing photo(s) fetched back from the cloud`);
    if (lastPhotoHeal.stillMissing) recordError('process', new Error(`${lastPhotoHeal.stillMissing} photo(s) are used by the shop but exist nowhere (this disk or the cloud)`), 'photo-heal');
    return lastPhotoHeal;
  };


  // ── Login Sentinel (24/7): customer accounts must not disappear, and the owner/manager login must not silently fall back to the default ──
  // It only ever ADDS back what the cloud copy has (see applyRestore); it never deletes or overwrites newer data.
  // Customers are never deleted by the shop, so "the cloud knows more customers than this server" always means they were lost.
  // (Orders are not used as a trigger: finished orders expire on purpose after 24 hours.)
  const sentinelInfo = { checks: 0, lastCheckAt: null as string | null, restores: 0, lastRestoreAt: null as string | null, lastNote: 'Starting…' };
  // The cloud keeps every customer record it ever saw (it never deletes). Some of those are old duplicates (same phone or username as
  // a customer that exists here) and can never be restored. So "cloud has more records" is only a hint: we look at WHO is really missing.
  let custCache: { at: number; cloudCount: number; localCount: number; truly: number; ignored: number } | null = null;
  let gapSince = 0; let credProof: { at: number; ok: boolean } | null = null;
  // The Gmail the owner connected is saved with the other logins. If this server has none (a restart wiped the local copy while the
  // owner/manager login came back from another file) it would silently fall back to the OLD Gmail from Secrets, so look for it in the cloud copy.
  let mailCloud: { at: number; login: { mailUser: string; mailAppPassword: string } | null } | null = null;
  const cloudMailLogin = async (force: boolean) => {
    if (!store) return null;
    if (mailCloud && !force && Date.now() - mailCloud.at < 10 * 60_000) return mailCloud.login;
    try {
      const d = await store.getDoc('meta', 'credentials');
      const c = d ? JSON.parse(d.json) : null;
      const login = c && typeof c.mailUser === 'string' && c.mailUser && typeof c.mailAppPassword === 'string' && c.mailAppPassword ? { mailUser: c.mailUser, mailAppPassword: c.mailAppPassword } : null;
      mailCloud = { at: Date.now(), login }; return login;
    } catch { return null; /* cloud unreachable: looked at again next time */ }
  };
  const sentinelProbe = async (force = false): Promise<{ problem: boolean; note: string; missingCustomers: number; credsReverted: boolean; unprotected?: string; mailLoginMissing?: boolean }> => {
    sentinelInfo.checks++; sentinelInfo.lastCheckAt = new Date().toISOString();
    if (!store || !mirror) return { problem: false, note: 'Cloud copy is not set up, so there is nothing to compare with.', missingCustomers: 0, credsReverted: false };
    if (process.env.OPS_SENTINEL === 'off') return { problem: false, note: 'Switched off (OPS_SENTINEL=off).', missingCustomers: 0, credsReverted: false };
    const live = deps.getShared();
    const cloudCount = await store.countDocs('customers');     // cheap: one count, no document reads
    let missing = 0, ignored = 0;
    if (cloudCount > live.customers.length || (custCache && custCache.truly > 0)) {
      const fresh = custCache && !force && custCache.cloudCount === cloudCount && custCache.localCount === live.customers.length && Date.now() - custCache.at < 10 * 60_000;
      if (fresh) { missing = custCache!.truly; ignored = custCache!.ignored; }
      else {
        const docs = await store.getDocs('customers');            // full read only when the numbers differ (and then at most every 10 minutes)
        const cust = assembleDocs(docs).customers;
        missing = mergeAdditive(live, { customers: cust, orders: [] }).addC.length;
        ignored = Math.max(0, cust.length - live.customers.length - missing);
        custCache = { at: Date.now(), cloudCount, localCount: live.customers.length, truly: missing, ignored };
      }
    } else custCache = null;
    let credsReverted = false;
    if (deps.credentialsAreDefault()) {
      try { const d = await store.getDoc('meta', 'credentials'); credsReverted = !!d; } catch { /* cloud unreachable: checked again next time */ }
    }
    let mailLoginMissing = false;
    if (deps.hasMailLogin && deps.restoreMailLogin && !deps.credentialsAreDefault() && !deps.hasMailLogin()) mailLoginMissing = !!(await cloudMailLogin(force));
    // the other direction: is what this server holds also in the cloud? (a login or customer that never reached the cloud is lost at the next restart)
    let unprotected = '';
    const gaps: string[] = [];
    if (cloudCount < live.customers.length) gaps.push(`${live.customers.length - cloudCount} customer(s) are not in the cloud copy yet`);
    if (!deps.credentialsAreDefault() && deps.readCredentials()) {
      if (!credProof || force || Date.now() - credProof.at > 120_000 || !credProof.ok) { try { credProof = { at: Date.now(), ok: !!(await store.getDoc('meta', 'credentials')) }; } catch { /* unreachable */ } }
      if (credProof && !credProof.ok) gaps.push('your owner/manager login is not saved in the cloud yet');
    }
    if (gaps.length) { if (!gapSince) gapSince = Date.now(); if (Date.now() - gapSince > 45_000 || force) unprotected = gaps.join(' and '); } else gapSince = 0;
    const note = missing || credsReverted || mailLoginMissing
      ? [mailLoginMissing ? 'the Gmail you connected in Owner Hub is missing on this server (it would fall back to the old Gmail from Secrets) but it is safe in the cloud copy' : '', missing ? `${missing} customer account(s) are missing here but safe in the cloud copy` : '', credsReverted ? 'the owner/manager login is back to the default but the cloud copy has the real one' : ''].filter(Boolean).join(' and ') + '.'
      : unprotected ? `Not safe yet: ${unprotected}. Saving them now.`
      : `All ${live.customers.length} customer accounts and the owner/manager logins are in place and saved in the cloud.${ignored ? ` (${ignored} old duplicate record(s) in the cloud copy are ignored on purpose.)` : ''}`;
    sentinelInfo.lastNote = note;
    return { problem: !!(missing || credsReverted || unprotected || mailLoginMissing), note, missingCustomers: missing, credsReverted, unprotected, mailLoginMissing };
  };
  const sentinelFix = async (): Promise<string> => {
    const p = await sentinelProbe(true);
    let pre = '';
    if (p.mailLoginMissing && deps.restoreMailLogin && deps.hasMailLogin && !deps.hasMailLogin()) {
      const login = await cloudMailLogin(true);   // read again: never restore from an old answer
      if (login && !deps.hasMailLogin()) {        // and never over a login that appeared in the meantime
        deps.restoreMailLogin(login); mailCloud = null;
        pre = 'Put back the Gmail you connected in Owner Hub (from the cloud copy). ';
        history('sentinel.mail-login', 'restored the saved Gmail login from the cloud copy', 'login-sentinel');
        if (!p.missingCustomers && !p.credsReverted && !p.unprotected) return pre.trim();
      }
    }
    if (!p.missingCustomers && !p.credsReverted && p.unprotected) {
      const r = await pushNow('sentinel: ' + p.unprotected);
      if (!r.ok) throw new Error('could not save to the cloud: ' + r.note);
      credProof = null; gapSince = 0;
      return `${pre}Saved to the cloud: ${p.unprotected}.`;
    }
    custCache = null; // after a restore always look again
    const r: any = await restoreApproved({ includeCatalog: true, includeCredentials: true }, 'login-sentinel');
    if (!r.ok) throw new Error(r.error || 'restore failed');
    sentinelInfo.restores++; sentinelInfo.lastRestoreAt = new Date().toISOString();
    const txt = `${pre}Pulled back from the cloud copy: ${r.customersAdded} customer(s), ${r.ordersAdded} order(s)${r.credentialsRestored ? ', the owner/manager login' : ''}${r.catalogRestored ? ', the products' : ''}.`;
    history('sentinel.restore', txt, 'login-sentinel');
    return txt;
  };

  // Recycle bin copies live in their own cloud collection ("trash"); the mirror and the backups never touch it.
  const trashCloud = {
    put: async (e: any) => { if (!store) throw new Error('no cloud copy'); const json = JSON.stringify(e); await store.putDocs([{ collection: 'trash', id: String(e.id), json, hash: crypto.createHash('sha1').update(json).digest('hex'), updatedAt: new Date().toISOString() }]); },
    list: async () => { if (!store) return []; return (await store.getDocs('trash')).map((d) => { try { return JSON.parse(d.json); } catch { return null; } }).filter(Boolean); },
    count: async () => (store ? store.countDocs('trash') : 0)
  };

  const jobsOk = () => (deps.jobsAllowed ? deps.jobsAllowed() : true);
  const scheduledSync = async () => (jobsOk() ? runSync() : { ok: false, wrote: 0, error: 'paused (safe mode)' });

  const healthChecks = (): Check[] => {
    const out: Check[] = [];
    const m = mirror?.status();
    if (!configured) out.push({ name: 'Cloud copy', level: 'warn', detail: startError ? 'Could not start: ' + startError : 'Not set up: data lives only on this server\'s disk. Add SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (or FIREBASE_SERVICE_ACCOUNT).' });
    else if (m?.pausedReason) out.push({ name: 'Cloud copy', level: 'fail', detail: 'PAUSED to protect the cloud copy: ' + m.pausedReason + '. Preview and approve a restore (or approve overwriting the cloud copy) in the Operations Center.' });
    else if (m?.lastError) out.push({ name: 'Cloud copy', level: 'warn', detail: `Last sync failed (${m.failures} in a row): ${m.lastError}` });
    else if (!m?.lastSyncAt) out.push({ name: 'Cloud copy', level: 'warn', detail: 'Connected, first copy not finished yet.' });
    else {
      const ageMin = (Date.now() - Date.parse(m.lastSyncAt)) / 60000;
      out.push({ name: 'Cloud copy', level: ageMin > 30 ? 'warn' : 'ok', detail: `Last checked ${Math.round(ageMin)} min ago. Stored in ${m.store}.` });
    }
    if (lastPhotoHeal) out.push(lastPhotoHeal.stillMissing
      ? { name: 'Photos', level: 'fail', detail: `${lastPhotoHeal.stillMissing} photo(s) / logo are missing on this server AND in the cloud. Upload them again. ${lastPhotoHeal.restored ? lastPhotoHeal.restored + ' others were brought back from the cloud.' : ''}` }
      : { name: 'Photos', level: 'ok', detail: `All ${lastPhotoHeal.referenced} photos are present${lastPhotoHeal.restored ? ` (${lastPhotoHeal.restored} were brought back from the cloud)` : ''}.` });
    if (lossCheck?.suspected) out.push({ name: 'Possible data loss', level: 'fail', detail: lossCheck.note });
    const ageH = lastBackupAgeH();
    out.push(!lastBackup ? { name: 'Backup', level: 'warn', detail: 'No backup yet (the first runs about 90 seconds after start).' }
      : lastBackup.verified === false ? { name: 'Backup', level: 'fail', detail: `The last backup (${lastBackup.name}) FAILED its restore test.` }
      : { name: 'Backup', level: ageH! > 72 ? 'fail' : ageH! > 30 ? 'warn' : 'ok', detail: `Last backup ${Math.round(ageH!)} h ago${lastBackup.verified ? ', restore-tested OK' : ''}.` });
    if (lastScan) out.push({ name: 'Data checks', level: lastScan.counts.error ? 'fail' : lastScan.counts.warn ? 'warn' : 'ok', detail: `${lastScan.counts.error} errors, ${lastScan.counts.warn} warnings, ${lastScan.counts.info} notes in ${lastScan.customers} customers / ${lastScan.orders} orders.` });
    if (lastGrowthAlert) out.push({ name: 'Storage growth', level: 'warn', detail: lastGrowthAlert });
    return out;
  };

  /** SAFE steps only, in order. Each step is independent: one failing does not stop the others. */
  const recoveryRun = async (by: string) => {
    const steps: Array<{ step: string; ok: boolean; detail: string }> = [];
    const step = async (name: string, fn: () => Promise<string> | string) => { try { steps.push({ step: name, ok: true, detail: await fn() }); } catch (e: any) { steps.push({ step: name, ok: false, detail: String(e?.message || e).slice(0, 120) }); } };
    await step('Clean leftover temp files', () => `${cleanupTemp(deps.dataDir).removed} removed`);
    await step('Copy changes to the cloud', async () => { if (!mirror) return 'skipped: cloud copy is not set up'; const r = await runSync(true); if (!r.ok) throw new Error(r.error); return `${r.wrote} record(s) written`; });
    await step('Check the data', () => { const r = runScan(); return `${r.counts.error} errors, ${r.counts.warn} warnings`; });
    if (deps.retryFailedEmails) await step('Retry failed e-mails', () => `${deps.retryFailedEmails!()} put back in the queue`);
    history('recovery.run', steps.map((x) => `${x.step}:${x.ok ? 'ok' : 'FAILED'}`).join(' | '), by);
    return { ok: steps.every((x) => x.ok), steps };
  };

  const status = async (compare = false) => {
    const live = deps.getShared();
    let cloud: any = null;
    if (mirror && compare) { try { cloud = await mirror.verify(live); } catch (e: any) { cloud = { error: String(e?.message || e).slice(0, 160) }; } }
    return {
      durable: {
        configured,
        store: store?.name || null,
        error: startError,
        topology: activeTopology,
        mirror: mirror?.status() || null,
        comparison: cloud
      },
      backups: { last: lastBackup, ageHours: lastBackupAgeH(), local: listLocalBackups(localBackups).slice(0, 20) },
      dataChecks: lastScan, storageGrowthAlert: lastGrowthAlert, dataLossCheck: lossCheck,
      recovery: readHistory()
    };
  };

  // the login keys have their own daily copy (the big backup does not carry them)
  const keysBackup = createKeysBackup({ dataDir: deps.dataDir, store, reload: deps.reloadKeys, history });
  // schedules
  const timers: NodeJS.Timeout[] = [];
  const every = (ms: number, fn: () => void, first: number) => { const t = setTimeout(fn, first); t.unref(); timers.push(t); const i = setInterval(fn, ms); i.unref(); timers.push(i); };
  const stamp = path.join(opsDir, '.last_backup');
  const safe = (fn: () => Promise<any> | any) => () => { try { Promise.resolve(fn()).catch((e) => recordError('job', e, 'ops-job')); } catch (e) { recordError('job', e, 'ops-job'); } };
  if (process.env.OPS_DURABLE_DISABLE !== '1') {
    every(5 * 60_000, safe(() => scheduledSync()), 20_000);
    every(3600_000, safe(() => runLossCheck()), 40_000);
    // after a wipe the keys come back first, then the copy is refreshed once a day
    const kStamp = path.join(opsDir, '.last_keys_backup');
    every(3600_000, safe(async () => {
      if (!jobsOk()) return;
      await keysBackup.restoreIfMissing();
      let due = true;
      try { due = Date.now() - fs.statSync(kStamp).mtimeMs > 23.5 * 3600_000; } catch { /* never ran */ }
      if (due) { const r = await keysBackup.run(); if (r.ok) { fs.mkdirSync(opsDir, { recursive: true }); fs.writeFileSync(kStamp, new Date().toISOString()); } }
    }), 30_000);
    every(3600_000, safe(() => healPhotos()), 15_000);
    if (profileCloud) {
      every(3600_000, safe(async () => { await profileCloud.heal(); }), 25_000); // after a wipe: customers' profile photos come back
      every(10 * 60_000, safe(async () => { await profileCloud.pushAll(); }), 90_000); // any photo the cloud does not have yet
    }
    const t2 = setTimeout(safe(() => healPhotos()), 120_000); t2.unref(); timers.push(t2); // again after a possible automatic restore
    every(3600_000, safe(async () => {
      if (!jobsOk()) return;
      let due = true;
      try { due = Date.now() - fs.statSync(stamp).mtimeMs > 23.5 * 3600_000; } catch { /* never ran */ }
      if (due) { await runBackup(); fs.writeFileSync(stamp, new Date().toISOString()); }
      runScan(); sampleGrowth();
    }), 90_000);
  }

  let syncTimer: NodeJS.Timeout | null = null;
  /** called after every save of the shop data: the cloud copy follows within ~10 seconds */
  const notifySaved = () => {
    if (!mirror || syncTimer || process.env.OPS_DURABLE_DISABLE === '1' || !jobsOk()) return;
    syncTimer = setTimeout(() => { syncTimer = null; safe(() => runSync())(); }, 3_000); syncTimer.unref();
  };

  // when the Head Agent last ran: kept in the cloud copy so a restart that wipes the server disk does not repeat the nightly run
  const headMark = {
    get: async (): Promise<number | null> => { try { const doc = await store?.getDoc('meta', 'head-last'); const at = doc ? Number(JSON.parse(doc.json).at) : NaN; return Number.isFinite(at) ? at : null; } catch { return null; } },
    set: async (at: number): Promise<void> => { try { if (store) await store.putDocs([{ collection: 'meta', id: 'head-last', json: JSON.stringify({ at }), hash: 'head-' + at, updatedAt: new Date(at).toISOString() }]); } catch { /* best effort */ } }
  };
  return { configured, topology: activeTopology, keysBackup, headMark, profilePhotos: profileCloud, notifySaved, pushNow, restoreFromBackup, previewBackup, runSync, reconcilePausedSync, forgetMirrorHashes: () => mirror?.forgetHashes(), scheduledSync, runLossCheck, healthChecks, recoveryRun, releaseMirror: (by: string) => { mirror?.release(); history('mirror.release', 'owner approved overwriting the cloud copy', by); }, runBackup, runScan, restorePreview, restoreApproved, fetchPhoto, deletePhotos, healPhotos, sentinelProbe, sentinelFix, sentinelInfo, trashCloud, drillRestore, drillInfo: () => lastDrill, status, history, listBackups: () => listLocalBackups(localBackups), localBackupDir: localBackups,
    stop: () => timers.forEach((t) => { clearTimeout(t); clearInterval(t); }) };
};

export type Durable = Awaited<ReturnType<typeof createDurable>>;

// Routes are registered right away (before the site's catch-all); the durable service behind them may still be starting.
export const registerDurableRoutes = (app: Express, dp: Promise<Durable>, requireOwner: RequestHandler) => {
  const wrap = (fn: (d: Durable, req: any, res: any) => any): RequestHandler => async (req, res, next) => {
    try { fn(await dp, req, res); } catch (e) { next(e); }
  };
  const who = (req: any) => String(req?.session?.userId || req?.auth?.userId || 'owner');
  app.get('/api/ops/durable', requireOwner, wrap(async (d, req, res) => { res.set('Cache-Control', 'no-store'); res.json(await d.status(req.query?.compare === '1')); }));
  app.post('/api/ops/data-check', requireOwner, wrap((d, _req, res) => res.json(d.runScan())));                         // READ
  app.post('/api/ops/mirror/sync', requireOwner, wrap(async (d, _req, res) => res.json(await d.runSync(true))));        // SAFE
  app.post('/api/ops/backup/run', requireOwner, wrap(async (d, req, res) => res.json({ ok: true, ...(await d.runBackup(who(req))) }))); // SAFE
  app.post('/api/ops/backup/verify', requireOwner, wrap((d, _req, res) => {                                             // SAFE (temp folder only)
    const l = d.listBackups()[0];
    if (!l) return res.status(404).json({ ok: false, error: 'No backup file yet.' });
    const v = verifyBackup(fs.readFileSync(path.join(d.localBackupDir, l.name)));
    res.json({ ok: v.ok, file: l.name, checks: v.checks });
  }));
  app.post('/api/ops/recovery/run', requireOwner, wrap(async (d, req, res) => res.json(await d.recoveryRun(who(req)))));                              // SAFE
  app.post('/api/ops/mirror/release', requireOwner, wrap((d, req, res) => {                                                                          // APPROVAL
    d.releaseMirror(who(req)); res.json({ ok: true });
  }));
  app.get('/api/ops/restore/preview', requireOwner, wrap(async (d, req, res) => res.json(req.query?.backup ? await d.previewBackup(String(req.query.backup)) : await d.restorePreview())));   // READ
  app.post('/api/ops/restore/approve', requireOwner, wrap(async (d, req, res) => {                                      // APPROVAL
    const o = { includeCatalog: !!req.body?.includeCatalog, includeCredentials: !!req.body?.includeCredentials };
    const r = req.body?.backup ? await d.restoreFromBackup(String(req.body.backup), o, who(req)) : await d.restoreApproved(o, who(req));
    res.status(r.ok ? 200 : 400).json(r);
  }));
};
export { BACKUP_PREFIX, decodeBackup };
