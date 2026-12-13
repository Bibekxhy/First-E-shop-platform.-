// Catalog Doctor: fixes the SHAPE of product photo data, never the content.
// It can change: the old front/back format (images=[front,back] + sides), empty or broken entries in a product's photo list,
// back photos that no longer match a front photo, a missing cover link.
// It never changes a name, a price, a size, an order or a customer, and it never deletes a product or a real photo.
// Things it can only REPORT (a price that is not a number, two products with the same id) are returned as `reportOnly`.
import { migrateLegacySides } from '../utils/sides';

export interface CatalogScan {
  fixable: number;                // how many products would change
  reportOnly: string[];           // problems no safe automatic fix exists for
  changes: string[];              // what would be (or was) changed, in plain words
}

const isUrl = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** Returns the repaired product (same object when nothing needed fixing) and what was done. */
export const repairProduct = (raw: any): { item: any; did: string[] } => {
  const did: string[] = [];
  if (!raw || typeof raw !== 'object') return { item: raw, did };
  let it: any = raw;

  const migrated = migrateLegacySides(it);
  if (migrated !== it) { it = migrated; did.push('moved the old front/back format to the new one'); }

  // photo list: keep real entries only, and keep every back photo attached to ITS front photo
  if (Array.isArray(it.images)) {
    const keep: number[] = [];
    it.images.forEach((u: unknown, i: number) => { if (isUrl(u)) keep.push(i); });
    if (keep.length !== it.images.length) {
      const images = keep.map((i) => it.images[i]);
      const backs = Array.isArray(it.backImages) ? keep.map((i) => (isUrl(it.backImages[i]) ? it.backImages[i] : '')) : undefined;
      const angles = Array.isArray(it.extraAngles)
        ? keep.map((i) => (Array.isArray(it.extraAngles[i]) ? it.extraAngles[i].filter(isUrl) : []))
        : undefined;
      it = {
        ...it,
        images,
        ...(backs ? { backImages: backs.some(Boolean) ? backs : undefined } : {}),
        ...(angles ? { extraAngles: angles.some((a) => a.length > 0) ? angles : undefined } : {})
      };
      did.push('removed empty entries from the photo list');
    }
  } else if (it.images !== undefined) {
    it = { ...it, images: isUrl(it.imageUrl) ? [it.imageUrl] : [] };
    did.push('rebuilt a broken photo list from the cover photo');
  }

  if (!isUrl(it.imageUrl) && Array.isArray(it.images) && it.images.length > 0) {
    it = { ...it, imageUrl: it.images[0] };
    did.push('set the missing cover photo from the first photo');
  }

  if (it.backImages !== undefined) {
    const n = Array.isArray(it.images) ? it.images.length : 0;
    if (!Array.isArray(it.backImages)) {
      const { backImages: _x, ...rest } = it; it = rest; did.push('dropped a broken back-photo list');
    } else if (it.backImages.length > n) {
      const trimmed = it.backImages.slice(0, n);
      it = { ...it, backImages: trimmed.some(isUrl) ? trimmed : undefined }; did.push('trimmed back photos that had no front photo');
    } else if (!it.backImages.some(isUrl)) {
      const { backImages: _x, ...rest } = it; it = rest; did.push('removed an empty back-photo list');
    }
  }

  if (it.extraAngles !== undefined) {
    const n = Array.isArray(it.images) ? it.images.length : 0;
    if (!Array.isArray(it.extraAngles)) {
      const { extraAngles: _x, ...rest } = it; it = rest; did.push('dropped a broken extra-angle list');
    } else {
      const trimmed = it.extraAngles.slice(0, n).map((arr: unknown) =>
        Array.isArray(arr) ? arr.filter(isUrl) : []
      );
      if (!trimmed.some((arr: string[]) => arr.length > 0)) {
        const { extraAngles: _x, ...rest } = it; it = rest; did.push('removed an empty extra-angle list');
      } else if (it.extraAngles.length > n) {
        it = { ...it, extraAngles: trimmed }; did.push('trimmed extra angles that had no front photo');
      }
    }
  }
  return { item: it, did };
};

export const scanCatalog = (groups: any[] | null | undefined): CatalogScan => {
  const out: CatalogScan = { fixable: 0, reportOnly: [], changes: [] };
  const ids = new Map<string, number>();
  for (const g of Array.isArray(groups) ? groups : []) {
    for (const it of Array.isArray(g?.items) ? g.items : []) {
      const { did } = repairProduct(it);
      if (did.length) { out.fixable++; if (out.changes.length < 20) out.changes.push(`${String(it?.name || it?.id || '?').slice(0, 40)}: ${did.join('; ')}`); }
      const id = String(it?.id ?? '');
      if (id) ids.set(id, (ids.get(id) || 0) + 1);
      const price = Number(it?.price);
      if (!Number.isFinite(price) || price < 0) out.reportOnly.push(`"${String(it?.name || id).slice(0, 40)}" has a price that is not a valid amount`);
    }
  }
  for (const [id, k] of ids) if (k > 1) out.reportOnly.push(`product id ${id} is used ${k} times`);
  out.reportOnly = out.reportOnly.slice(0, 10);
  return out;
};

/** Applies every safe repair. Returns new groups (unchanged groups/items keep their identity). */
export const repairCatalog = (groups: any[]): { groups: any[]; fixed: number; changes: string[] } => {
  let fixed = 0; const changes: string[] = [];
  const next = (Array.isArray(groups) ? groups : []).map((g) => {
    if (!g || !Array.isArray(g.items)) return g;
    let touched = false;
    const items = g.items.map((it: any) => {
      const r = repairProduct(it);
      if (r.did.length) { touched = true; fixed++; if (changes.length < 20) changes.push(`${String(it?.name || it?.id || '?').slice(0, 40)}: ${r.did.join('; ')}`); }
      return r.item;
    });
    return touched ? { ...g, items } : g;
  });
  return { groups: next, fixed, changes };
};
