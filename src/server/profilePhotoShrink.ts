// Makes a customer's profile photo smaller (a phone photo is 3 to 10 MB; recognising a customer at the door needs about 50 to 100 KB).
// By default every new photo is shrunk to 640 px (set PROFILE_PHOTO_SHRINK=0 to keep originals), and a photo is also shrunk whenever
// keeping the original would pass the shop-wide space limit (so a full server shrinks new photos instead of refusing them).
// It never makes things worse: if the picture library is missing or the result is not smaller, null is returned and the caller keeps the original.

export const SHRINK_MAX_EDGE = (() => { const n = Number(process.env.PROFILE_PHOTO_MAX_EDGE); return Number.isFinite(n) && n >= 200 && n <= 4000 ? Math.round(n) : 640; })();
export const SHRINK_QUALITY = 85;
export const SHRINK_ALWAYS = !['0', 'off', 'false', 'no'].includes(String(process.env.PROFILE_PHOTO_SHRINK ?? '').trim().toLowerCase());

let sharpLoad: Promise<any> | null = null;
const loadSharp = (): Promise<any> => (sharpLoad ||= import('sharp').then((m: any) => m.default || m).catch(() => null));

/** the photo as a smaller JPEG (longest side at most `edge` pixels, turned the right way up, transparent areas made white), or null to keep the original */
export async function shrinkPhoto(bytes: Buffer, opts: { edge?: number; quality?: number } = {}): Promise<Buffer | null> {
  try {
    const sharp = await loadSharp();
    if (!sharp) return null;
    const out: Buffer = await sharp(bytes, { failOn: 'none', animated: false, limitInputPixels: 100_000_000 })
      .rotate() // the phone's "which way is up" note is not kept in the new file, so it is applied now
      .resize({ width: opts.edge ?? SHRINK_MAX_EDGE, height: opts.edge ?? SHRINK_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: opts.quality ?? SHRINK_QUALITY, mozjpeg: true })
      .toBuffer();
    return out.length > 0 && out.length < bytes.length ? out : null;
  } catch { return null; }
}
