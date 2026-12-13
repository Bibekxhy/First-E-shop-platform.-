// Shrinking a profile photo: smaller, the right way up, never worse than the original.
import sharp from 'sharp';
import { shrinkPhoto, SHRINK_MAX_EDGE, SHRINK_ALWAYS } from '../src/server/profilePhotoShrink.ts';
import { sniffPhoto, photoSpaceCheck } from '../src/server/profilePhotos.ts';
let f = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) f++; };

const noise = (w, h, ch = 3) => ({ create: { width: w, height: h, channels: ch, background: ch === 4 ? { r: 255, g: 0, b: 0, alpha: 0 } : { r: 120, g: 120, b: 120 }, ...(ch === 3 ? { noise: { type: 'gaussian', mean: 128, sigma: 70 } } : {}) } });

{ // a big phone photo
  const big = await sharp(noise(3000, 4000)).jpeg({ quality: 95 }).toBuffer();
  const s = await shrinkPhoto(big);
  ok(big.length > 3_000_000, 'the test photo is big (' + Math.round(big.length / 1e6 * 10) / 10 + ' MB)');
  ok(!!s && s.length < big.length / 3, 'it comes out much smaller (' + (s ? Math.round(s.length / 1024) : '-') + ' KB)');
  ok(SHRINK_MAX_EDGE === 640 && SHRINK_ALWAYS === true, 'by default the shop shrinks every photo to 640 pixels');
  const m = await sharp(s).metadata();
  ok(Math.max(m.width, m.height) === 640 && m.format === 'jpeg', 'longest side is 640 pixels (the default), still a JPEG (' + m.width + 'x' + m.height + ')');
  ok(Math.abs(m.width / m.height - 0.75) < 0.01, 'the shape is kept');
  ok(sniffPhoto(s) === 'jpeg', 'the shop accepts the result as a picture');
}
{ // a phone that took the picture sideways (orientation note 6): the result is turned the right way up
  const side = await sharp(noise(800, 400)).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer();
  const s = await shrinkPhoto(side, { edge: 300 });
  const m = await sharp(s).metadata();
  ok(!!s && m.width < m.height, 'a picture marked "turn it 90 degrees" is turned (' + (m && m.width) + 'x' + (m && m.height) + ')');
}
{ // transparent PNG becomes white, not black
  const png = await sharp(noise(2000, 2000, 4)).png({ compressionLevel: 0 }).toBuffer();
  const s = await shrinkPhoto(png);
  ok(!!s, 'a transparent PNG can be shrunk');
  if (s) { const { data } = await sharp(s).raw().toBuffer({ resolveWithObject: true }); ok(data[0] > 240 && data[1] > 240 && data[2] > 240, 'its transparent area is white'); }
}
{ // never worse
  const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); // a 70-byte picture: a JPEG would be bigger
  ok((await shrinkPhoto(tiny)) === null, 'a picture that is already small is kept as it is (null)');
  ok((await shrinkPhoto(Buffer.from('this is not a picture'))) === null, 'something that is not a picture gives null');
  ok((await shrinkPhoto(Buffer.alloc(0))) === null, 'an empty file gives null');
}
{ // the Ops-center line about photo space
  const mk = (used, n) => ({ totalBytes: () => used, list: () => new Array(n) });
  const MB = 1024 * 1024;
  ok(photoSpaceCheck(mk(10 * MB, 100), 300 * MB).level === 'ok', 'plenty of room: ok');
  const w = photoSpaceCheck(mk(250 * MB, 3000), 300 * MB);
  ok(w.level === 'warn' && /83%/.test(w.detail) && /PROFILE_PHOTO_TOTAL_MB/.test(w.detail), 'over 80 %: a warning that says what to do (' + w.detail + ')');
  ok(photoSpaceCheck(mk(900 * MB, 9000), 0).level === 'ok', 'no limit set: ok');
  ok(photoSpaceCheck({ totalBytes: () => { throw new Error('x'); }, list: () => [] }, 1).level === 'warn', 'if it cannot measure, it says so instead of crashing');
}
console.log(f ? 'FAILED' : 'all passed'); process.exit(f ? 1 : 0);
