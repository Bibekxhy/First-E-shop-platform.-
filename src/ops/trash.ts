// Recycle bin. Whenever the owner deletes products or groups (or "delete all"), the deleted things are first copied here:
// into a local file AND into the cloud copy. From the Operations Center the owner can Recover them or Delete them forever.
// Items stay up to 30 days before automatic permanent removal, and deleting from the Recycle Bin erases them forever locally and in the cloud.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const TRASH_RETENTION_DAYS = 30;
export const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export type TrashKind = 'product' | 'group' | 'catalog';
export interface TrashEntry {
  id: string; kind: TrashKind; name: string; count: number; deletedAt: string; deletedBy: string;
  state: 'deleted' | 'recovered' | 'purged'; recoveredAt?: string; purgedAt?: string;
  payload: any;            // product: { group, item } · group: { group } · catalog: { groups }
  cloud?: boolean;         // true once the cloud copy has this exact version
}

const newId = () => 't' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const itemsOf = (g: any): any[] => (Array.isArray(g?.items) ? g.items : []);
const nameOfGroup = (g: any) => String(g?.name || itemsOf(g)[0]?.name || 'Untitled group');

/** What disappeared between the old catalog and the new one. Pure. */
export const diffDeleted = (prev: any[] | null | undefined, next: any[], by: string, now = () => new Date().toISOString()): TrashEntry[] => {
  const before = Array.isArray(prev) ? prev : [];
  const nextById = new Map((next || []).map((g: any) => [g?.id, g]));
  const out: TrashEntry[] = [];
  const goneGroups = before.filter((g: any) => g?.id && !nextById.has(g.id));
  if (goneGroups.length === 1) {
    const g = goneGroups[0];
    out.push({ id: newId(), kind: 'group', name: nameOfGroup(g), count: Math.max(1, itemsOf(g).length), deletedAt: now(), deletedBy: by, state: 'deleted', payload: { group: g } });
  } else if (goneGroups.length > 1) {
    out.push({ id: newId(), kind: 'catalog', name: `${goneGroups.length} groups`, count: goneGroups.reduce((n: number, g: any) => n + Math.max(1, itemsOf(g).length), 0), deletedAt: now(), deletedBy: by, state: 'deleted', payload: { groups: goneGroups } });
  }
  for (const g of before) {
    const still: any = nextById.get(g?.id);
    if (!still) continue;
    const keep = new Set(itemsOf(still).map((i: any) => i?.id));
    const shell = { ...g, items: [] };
    for (const it of itemsOf(g)) if (it?.id && !keep.has(it.id)) out.push({ id: newId(), kind: 'product', name: String(it.name || g.name || 'Product'), count: 1, deletedAt: now(), deletedBy: by, state: 'deleted', payload: { group: shell, item: it } });
  }
  return out;
};

export const catalogEntry = (groups: any[], by: string, label = 'Delete all'): TrashEntry | null => {
  if (!groups?.length) return null;
  const n = groups.reduce((c: number, g: any) => c + Math.max(1, itemsOf(g).length), 0);
  return { id: newId(), kind: 'catalog', name: `${label}: whole catalog (${groups.length} groups)`, count: n, deletedAt: new Date().toISOString(), deletedBy: by, state: 'deleted', payload: { groups } };
};

/** Put an entry back into a catalog. Never overwrites anything that already exists. Pure. */
export const applyRecovery = (groups: any[], e: TrashEntry): { groups: any[]; added: number } => {
  const out = [...(groups || [])];
  let added = 0;
  const addGroup = (g: any) => {
    const i = out.findIndex((x: any) => x?.id === g.id);
    if (i < 0) { out.push(g); added += Math.max(1, itemsOf(g).length); return; }
    const have = new Set(itemsOf(out[i]).map((x: any) => x?.id));
    const extra = itemsOf(g).filter((x: any) => !have.has(x?.id));
    if (extra.length) { out[i] = { ...out[i], items: [...itemsOf(out[i]), ...extra] }; added += extra.length; }
  };
  if (e.kind === 'group') addGroup(e.payload.group);
  else if (e.kind === 'catalog') (e.payload.groups || []).forEach(addGroup);
  else addGroup({ ...e.payload.group, items: [e.payload.item] });
  return { groups: out, added };
};

/** every /api/img/<file> mentioned by deleted things that can still be recovered: those photo files are kept on disk */
export const trashPhotoNames = (entries: TrashEntry[]): Set<string> => {
  const keep = new Set<string>();
  for (const e of entries) if (e.state === 'deleted') for (const m of JSON.stringify(e.payload).matchAll(/\/api\/img\/([a-f0-9]{40}\.(?:jpg|png|webp|gif))/g)) keep.add(m[1]);
  return keep;
};

/** Extract up to `limit` preview image URLs (local /api/img/, /assets/, data:, or https://) from a trash entry payload without returning raw payload */
const extractPreviewPhotos = (e: TrashEntry, limit = 8): string[] => {
  if (e.state !== 'deleted' || !e.payload) return [];
  const seen = new Set<string>();
  const addUrl = (u: any) => {
    if (typeof u !== 'string') return;
    const s = u.trim();
    if (!s || s.startsWith('data:')) return;
    if (!seen.has(s) && seen.size < limit) seen.add(s);
  };
  const scanItem = (it: any) => {
    if (!it || typeof it !== 'object') return;
    addUrl(it.imageUrl);
    if (Array.isArray(it.images)) for (const u of it.images) addUrl(u);
    if (Array.isArray(it.backImages)) for (const u of it.backImages) addUrl(u);
    if (Array.isArray(it.extraAngles)) for (const arr of it.extraAngles) if (Array.isArray(arr)) for (const u of arr) addUrl(u);
  };
  const scanGroup = (g: any) => {
    if (!g || typeof g !== 'object') return;
    addUrl(g.imageUrl);
    for (const it of itemsOf(g)) {
      scanItem(it);
      if (seen.size >= limit) break;
    }
  };
  if (e.kind === 'product') {
    scanItem(e.payload.item);
    scanGroup(e.payload.group);
  } else if (e.kind === 'group') {
    scanGroup(e.payload.group);
  } else if (e.kind === 'catalog' && Array.isArray(e.payload.groups)) {
    for (const g of e.payload.groups) {
      scanGroup(g);
      if (seen.size >= limit) break;
    }
  }
  return [...seen];
};

const extractMeta = (e: TrashEntry) => {
  if (e.state !== 'deleted' || !e.payload) return undefined;
  if (e.kind === 'product') {
    const it = e.payload.item || {};
    const g = e.payload.group || {};
    return {
      category: String(it.category || g.category || '').trim() || undefined,
      subcategory: String(it.subcategory || g.subcategory || '').trim() || undefined,
      gender: String(it.gender || g.gender || '').trim() || undefined,
      price: typeof it.price === 'number' ? it.price : undefined,
      code: String(it.token || it.code || '').trim() || undefined
    };
  }
  if (e.kind === 'group') {
    const g = e.payload.group || {};
    const first = itemsOf(g)[0] || {};
    return {
      category: String(g.category || first.category || '').trim() || undefined,
      gender: String(g.gender || first.gender || '').trim() || undefined,
      price: typeof first.price === 'number' ? first.price : undefined
    };
  }
  if (e.kind === 'catalog' && Array.isArray(e.payload.groups)) {
    const cats = [...new Set(e.payload.groups.map((g: any) => String(g?.category || '').trim()).filter(Boolean))].slice(0, 3);
    return { category: cats.join(', ') || undefined };
  }
  return undefined;
};

export interface CloudTrash { put: (e: TrashEntry) => Promise<void>; list: () => Promise<TrashEntry[]> }

export const createTrash = (file: string, cloud: () => CloudTrash | null) => {
  let entries: TrashEntry[] = [];
  const load = () => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(j)) entries = j; } catch { entries = []; } };
  const save = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(entries)); fs.renameSync(file + '.tmp', file); };
  load();
  const pushCloud = async (e: TrashEntry) => { const c = cloud(); if (!c) return false; try { await c.put({ ...e, cloud: undefined }); e.cloud = true; return true; } catch { e.cloud = false; return false; } };

  const purgeOneLocal = (e: TrashEntry, nowIso: string) => {
    e.state = 'purged';
    e.purgedAt = nowIso;
    e.payload = null;
    e.cloud = false;
  };

  return {
    all: () => entries,
    hydrate: (remote: TrashEntry[]) => {
      if (!Array.isArray(remote)) return;
      entries = remote.map((r) => ({ ...r, payload: r.state === 'purged' ? null : r.payload, cloud: true }));
      save();
    },
    /** record deleted things (local first, then the cloud copy) */
    add: async (list: TrashEntry[]) => {
      if (!list.length) return;
      for (const e of list) { e.cloud = false; entries.push(e); }
      save();
      for (const e of list) await pushCloud(e);
      save();
    },
    /** bring entries that only exist in the cloud (e.g. after the disk was wiped) back, and keep purged tombstones permanently purged */
    sync: async (): Promise<{ adopted: number; pushed: number; failed: number }> => {
      const c = cloud(); if (!c) return { adopted: 0, pushed: 0, failed: 0 };
      let adopted = 0, pushed = 0, failed = 0;
      const remote = await c.list();
      for (const r of remote) {
        const mine = entries.find((x) => x.id === r.id);
        if (!mine) {
          entries.push({ ...r, payload: r.state === 'purged' ? null : r.payload, cloud: true });
          adopted++;
        } else if (mine.state === 'deleted' && r.state !== 'deleted') {
          Object.assign(mine, {
            state: r.state,
            recoveredAt: r.recoveredAt,
            purgedAt: r.purgedAt,
            payload: r.state === 'purged' ? null : mine.payload,
            cloud: true
          });
          adopted++;
        }
      }
      for (const e of entries) {
        const r = remote.find((x) => x.id === e.id);
        if (e.cloud === false || !r || r.state !== e.state) { if (await pushCloud(e)) pushed++; else failed++; }
        else e.cloud = true;
      }
      if (adopted || pushed) save();
      return { adopted, pushed, failed };
    },
    unsynced: () => entries.filter((e) => e.cloud === false).length,
    get: (id: string) => entries.find((e) => e.id === id) || null,
    markRecovered: async (e: TrashEntry) => { e.state = 'recovered'; e.recoveredAt = new Date().toISOString(); save(); await pushCloud(e); save(); },
    /** forever: the content is erased locally and in the cloud copy (only a small "deleted forever" note stays) */
    purge: async (e: TrashEntry) => { purgeOneLocal(e, new Date().toISOString()); save(); await pushCloud(e); save(); },
    /** forever in batch: erase multiple entries cleanly locally and in the cloud */
    purgeMany: async (list: TrashEntry[]) => {
      if (!list.length) return 0;
      const nowIso = new Date().toISOString();
      for (const e of list) purgeOneLocal(e, nowIso);
      save();
      for (const e of list) await pushCloud(e);
      save();
      return list.length;
    },
    /** auto-purge items past the 30-day Gallery retention window */
    sweepExpired: async (nowMs = Date.now()) => {
      const expired = entries.filter((e) => {
        if (e.state !== 'deleted') return false;
        const ts = Date.parse(e.deletedAt);
        return Number.isFinite(ts) && ts + TRASH_RETENTION_MS <= nowMs;
      });
      if (!expired.length) return { count: 0, entries: [] as TrashEntry[] };
      const nowIso = new Date(nowMs).toISOString();
      for (const e of expired) purgeOneLocal(e, nowIso);
      save();
      for (const e of expired) await pushCloud(e);
      save();
      return { count: expired.length, entries: expired };
    },
    /** list for the screen: no payload, newest first, with retention countdown and preview URLs */
    summary: (nowMs = Date.now()) => [...entries].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)).map(({ payload, ...rest }) => {
      const ts = Date.parse(rest.deletedAt);
      const expiresMs = Number.isFinite(ts) ? ts + TRASH_RETENTION_MS : nowMs + TRASH_RETENTION_MS;
      const daysLeft = Math.max(0, Math.ceil((expiresMs - nowMs) / 86_400_000));
      const fullEntry = { ...rest, payload } as TrashEntry;
      return {
        ...rest,
        daysLeft,
        expiresAt: new Date(expiresMs).toISOString(),
        photos: extractPreviewPhotos(fullEntry),
        meta: extractMeta(fullEntry)
      };
    })
  };
};
export type Trash = ReturnType<typeof createTrash>;

