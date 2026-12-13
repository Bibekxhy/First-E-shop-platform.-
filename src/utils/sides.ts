import type { ProductItem } from '../types/store';

/**
 * Front + Back photos.
 * `images` holds the FRONT photos (what the shop shows and swipes through).
 * `backImages[i]` is the back of `images[i]` (same position). Missing / empty = that picture has no back.
 */
export const backOf = (p: Pick<ProductItem, 'backImages'> | null | undefined, index: number): string => {
  const b = p?.backImages?.[index];
  return typeof b === 'string' ? b : '';
};

export const hasBack = (p: Pick<ProductItem, 'backImages'> | null | undefined): boolean =>
  Array.isArray(p?.backImages) && p!.backImages!.some((b) => typeof b === 'string' && b.length > 0);

/** Remove the back that belongs to the front photo at `index` (call together with removing that front photo). */
export const withoutBackAt = (backImages: string[] | undefined, index: number): string[] | undefined => {
  if (!Array.isArray(backImages)) return backImages;
  const next = backImages.filter((_, i) => i !== index);
  return next.some(Boolean) ? next : undefined;
};

export interface ProductAngle {
  url: string;
  label: string;
  kind: 'front' | 'back' | 'angle';
}

export const extraAnglesOf = (p: Pick<ProductItem, 'extraAngles'> | null | undefined, index: number): string[] => {
  const arr = p?.extraAngles?.[index];
  return Array.isArray(arr) ? arr.filter((u): u is string => typeof u === 'string' && u.trim().length > 0) : [];
};

export const hasExtraAngles = (p: Pick<ProductItem, 'extraAngles'> | null | undefined): boolean =>
  Array.isArray(p?.extraAngles) && p!.extraAngles!.some((arr) => Array.isArray(arr) && arr.some((u) => typeof u === 'string' && u.trim().length > 0));

export const sanitizeExtraAngles = (raw: unknown, maxLen?: number): string[][] | undefined => {
  if (!Array.isArray(raw)) return undefined;
  const sliced = typeof maxLen === 'number' ? raw.slice(0, maxLen) : raw;
  const cleaned = sliced.map((arr) =>
    Array.isArray(arr) ? arr.filter((u): u is string => typeof u === 'string' && u.trim().length > 0) : []
  );
  return cleaned.some((arr) => arr.length > 0) ? cleaned : undefined;
};

/** Remove the extra angles belonging to the front photo at `index`. */
export const withoutAnglesAt = (extraAngles: string[][] | undefined, index: number): string[][] | undefined => {
  if (!Array.isArray(extraAngles)) return extraAngles;
  const next = extraAngles.filter((_, i) => i !== index);
  return next.some((arr) => Array.isArray(arr) && arr.length > 0) ? next : undefined;
};

/** Ordered sequence of angles for a product image at `index`: Front -> Back (if any) -> Plus Angles (if any). */
export const anglesOf = (
  p: Pick<ProductItem, 'imageUrl' | 'images' | 'backImages' | 'extraAngles'> | null | undefined,
  index: number,
  frontOverride?: string
): ProductAngle[] => {
  if (!p) return frontOverride ? [{ url: frontOverride, label: 'Front', kind: 'front' }] : [];
  const front = frontOverride || p.images?.[index] || p.imageUrl || '';
  const list: ProductAngle[] = [];
  if (front) list.push({ url: front, label: 'Front', kind: 'front' });
  const back = backOf(p, index);
  if (back) list.push({ url: back, label: 'Back', kind: 'back' });
  const extras = extraAnglesOf(p, index);
  extras.forEach((url, k) => {
    list.push({ url, label: `Angle ${k + 1}`, kind: 'angle' });
  });
  return list;
};

export interface GroupPlaylistFrame extends ProductAngle {
  slideIdx: number;
  angleIdx: number;
}

/**
 * Full ordered playback sequence across every slide of a product or grouped upload:
 * Slide 0 (Front -> Back -> Extra Angles) -> Slide 1 (Front -> Back -> Extra Angles) -> ...
 */
export const allAnglesOfProduct = (
  p: Pick<ProductItem, 'imageUrl' | 'images' | 'backImages' | 'extraAngles'> | null | undefined,
  imagesOverride?: string[]
): GroupPlaylistFrame[] => {
  const images =
    Array.isArray(imagesOverride) && imagesOverride.length > 0
      ? imagesOverride.filter(Boolean)
      : Array.isArray(p?.images) && p!.images!.length > 0
      ? p!.images!.filter(Boolean)
      : p?.imageUrl
      ? [p.imageUrl]
      : [];

  if (images.length === 0) return [];

  const productImages = Array.isArray(p?.images) ? p!.images! : [];
  const frames: GroupPlaylistFrame[] = [];

  images.forEach((slideUrl, slideIdx) => {
    let ownIdx = -1;
    if (!imagesOverride?.length) {
      ownIdx = slideIdx;
    } else if (
      productImages[slideIdx] === slideUrl ||
      (!productImages.length && slideIdx === 0 && p?.imageUrl === slideUrl)
    ) {
      ownIdx = slideIdx;
    } else if (productImages.length > 0) {
      ownIdx = productImages.indexOf(slideUrl);
    }

    const slideAngles =
      ownIdx >= 0 && p
        ? anglesOf(p, ownIdx, slideUrl)
        : [{ url: slideUrl, label: 'Front', kind: 'front' as const }];

    slideAngles.forEach((ang, angleIdx) => {
      frames.push({
        ...ang,
        slideIdx,
        angleIdx
      });
    });
  });

  return frames;
};

/** Older saves used images=[front, back] + sides:true. Turn them into images=[front] + backImages=[back]. */
export const migrateLegacySides = <T extends ProductItem>(it: T): T => {
  if (it.sides && !it.backImages && Array.isArray(it.images) && it.images.length === 2) {
    const { sides: _drop, ...rest } = it as any;
    return { ...rest, imageUrl: it.images[0], images: [it.images[0]], backImages: [it.images[1]] } as T;
  }
  if (it.sides) {
    const { sides: _drop, ...rest } = it as any;
    return rest as T;
  }
  return it;
};
