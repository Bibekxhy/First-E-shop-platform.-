// Backup / restore helpers shared by the browser (StoreContext) and the server.
// Everything here is plain TypeScript with no browser or server dependencies, so both sides
// compute exactly the same checksum and a restored catalog can be proven identical to the backup.
import type { ProductGroup, ProductItem } from '../types/store';

export const BACKUP_FORMAT_VERSION = 2;
export const RESET_COUNTDOWN_SECONDS = 60;

// ── Checksum ────────────────────────────────────────────────────────────────
// Covers every group (id, name, default price) and every product (id, name, price) in order.
// It does not include photos, because the server turns inline photos into short links.
export const catalogChecksum = (groups: ProductGroup[]): string => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
  };
  let groupsCount = 0;
  let productsCount = 0;
  for (const g of Array.isArray(groups) ? groups : []) {
    groupsCount++;
    feed(`G\u0001${g?.id ?? ''}\u0001${g?.name ?? ''}\u0001${g?.defaultPrice ?? ''}\u0002`);
    for (const it of Array.isArray(g?.items) ? g.items : []) {
      productsCount++;
      feed(`I\u0001${it?.id ?? ''}\u0001${it?.name ?? ''}\u0001${it?.price ?? ''}\u0002`);
    }
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
  return `${groupsCount}g-${productsCount}p-${hex}`;
};

export const countProducts = (groups: ProductGroup[]): number =>
  (Array.isArray(groups) ? groups : []).reduce((n, g) => n + (Array.isArray(g?.items) ? g.items.length : 0), 0);

// ── Upload in pieces (restore) ──────────────────────────────────────────────
// A piece is a group with only some of its products; `__continues` marks a piece that carries on
// the group of the piece before it. The server glues them back together in the same order.
export type GroupPiece = Omit<ProductGroup, 'items'> & { items: ProductItem[]; __continues?: boolean };

export const splitIntoPieces = (groups: ProductGroup[], maxChars = 6_000_000): GroupPiece[][] => {
  const batches: GroupPiece[][] = [];
  let batch: GroupPiece[] = [];
  let size = 0;
  const flush = () => {
    if (batch.length) batches.push(batch);
    batch = [];
    size = 0;
  };
  for (const g of groups) {
    const items = Array.isArray(g.items) ? g.items : [];
    const { items: _ignored, ...head } = g;
    if (items.length === 0) {
      batch.push({ ...head, items: [] });
      continue;
    }
    let current: GroupPiece | null = null;
    let first = true;
    for (const it of items) {
      const itemSize = JSON.stringify(it).length;
      if (current && size + itemSize > maxChars) {
        flush();
        current = null;
      }
      if (!current) {
        current = { ...head, items: [], ...(first ? {} : { __continues: true }) };
        batch.push(current);
        first = false;
      }
      current.items.push(it);
      size += itemSize;
    }
  }
  flush();
  return batches;
};

// Server side: glue the pieces back into whole groups
export const mergePieces = (target: ProductGroup[], pieces: GroupPiece[]): void => {
  for (const p of pieces) {
    const { __continues, ...group } = p;
    const last = target[target.length - 1];
    if (__continues && last && last.id === group.id) {
      last.items.push(...(Array.isArray(group.items) ? group.items : []));
    } else {
      target.push({ ...group, items: Array.isArray(group.items) ? [...group.items] : [] });
    }
  }
};

// ── Download (backup) ───────────────────────────────────────────────────────
const PHOTO_LINK = /^\/api\/img\//;

const collectPhotoLinks = (value: unknown, into: Set<string>) => {
  if (typeof value === 'string') {
    if (PHOTO_LINK.test(value)) into.add(value);
  } else if (Array.isArray(value)) {
    value.forEach((v) => collectPhotoLinks(v, into));
  } else if (value && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach((v) => collectPhotoLinks(v, into));
  }
};

const swapPhotoLinks = (value: any, map: Map<string, string>): any => {
  if (typeof value === 'string') return PHOTO_LINK.test(value) && map.has(value) ? map.get(value)! : value;
  if (Array.isArray(value)) return value.map((v) => swapPhotoLinks(v, map));
  if (value && typeof value === 'object') {
    const out: any = {};
    for (const k of Object.keys(value)) out[k] = swapPhotoLinks(value[k], map);
    return out;
  }
  return value;
};

const runPool = async <T,>(list: T[], limit: number, fn: (x: T) => Promise<void>) => {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      await fn(list[i]);
    }
  });
  await Promise.all(workers);
};

export interface BackupStats {
  groups: number;
  products: number;
  checksum: string;
  photosEmbedded: number;
  photosMissing: number;
  bytes: number;
}

// Builds the backup file piece by piece (no single giant string) and downloads photos a few at a time,
// so a catalog with thousands of products does not freeze or crash the phone.
export const buildBackupBlob = async (opts: {
  groups: ProductGroup[];
  header: Record<string, unknown>;
  extras: Record<string, unknown>;
  photoToDataUrl: (link: string) => Promise<string | null>;
  onProgress?: (done: number, total: number) => void;
  batchSize?: number;
  concurrency?: number;
}): Promise<{ blob: Blob; stats: BackupStats }> => {
  const { groups, header, extras, photoToDataUrl, onProgress } = opts;
  const batchSize = opts.batchSize ?? 25;
  const concurrency = opts.concurrency ?? 6;
  const total = countProducts(groups);
  const parts: string[] = [];
  let done = 0;
  let embedded = 0;
  const missing = new Set<string>();

  parts.push('{');
  for (const [k, v] of Object.entries(header)) parts.push(`${JSON.stringify(k)}:${JSON.stringify(v)},`);
  parts.push('"records":{"groups":[');

  let firstGroup = true;
  for (const g of groups) {
    const { items, ...rest } = g;
    const head = JSON.stringify(rest);
    parts.push((firstGroup ? '' : ',') + head.slice(0, -1) + (head.length > 2 ? ',' : '') + '"items":[');
    firstGroup = false;

    const list = Array.isArray(items) ? items : [];
    let firstItem = true;
    for (let i = 0; i < list.length; i += batchSize) {
      const slice = list.slice(i, i + batchSize);
      const links = new Set<string>();
      collectPhotoLinks(slice, links);
      const dataMap = new Map<string, string>();
      await runPool([...links], concurrency, async (link) => {
        let data: string | null = null;
        try { data = await photoToDataUrl(link); } catch { data = null; }
        if (data) { dataMap.set(link, data); embedded++; } else { missing.add(link); }
      });
      for (const it of slice) {
        parts.push((firstItem ? '' : ',') + JSON.stringify(swapPhotoLinks(it, dataMap)));
        firstItem = false;
      }
      done += slice.length;
      onProgress?.(done, total);
    }
    parts.push(']}');
  }
  parts.push(']');
  for (const [k, v] of Object.entries(extras)) parts.push(`,${JSON.stringify(k)}:${JSON.stringify(v)}`);
  parts.push('}');

  const stats: BackupStats = {
    groups: groups.length,
    products: total,
    checksum: catalogChecksum(groups),
    photosEmbedded: embedded,
    photosMissing: missing.size,
    bytes: 0
  };
  parts.push(`,"integrity":${JSON.stringify({ ...stats, bytes: undefined })}}`);
  const blob = new Blob(parts, { type: 'application/json' });
  stats.bytes = blob.size;
  return { blob, stats };
};

// ── Reading a backup file (restore) ─────────────────────────────────────────
export interface ParsedBackup {
  groups: ProductGroup[];
  recordedChecksum?: string;
  recordedProducts?: number;
  photosMissing?: number;
}

export const parseBackupText = (text: string): ParsedBackup | null => {
  let data: any;
  try { data = JSON.parse(text); } catch { return null; }
  const rec = data && typeof data === 'object' ? data.records : null;
  if (!rec) return null;
  // Version 1 files stored the catalog twice; the published copy is what customers saw
  const raw = Array.isArray(rec.publishedGroups) ? rec.publishedGroups : rec.groups;
  if (!Array.isArray(raw)) return null;
  const integ = data.integrity && typeof data.integrity === 'object' ? data.integrity : null;
  return {
    groups: raw,
    recordedChecksum: typeof integ?.checksum === 'string' ? integ.checksum : undefined,
    recordedProducts: typeof integ?.products === 'number' ? integ.products : undefined,
    photosMissing: typeof integ?.photosMissing === 'number' ? integ.photosMissing : undefined
  };
};
