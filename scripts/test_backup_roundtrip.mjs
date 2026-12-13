// Round-trip test for the backup / restore helpers: npx tsx scripts/test_backup_roundtrip.mjs (also run by CI)
// Builds a 1,600-product catalog, "downloads" it, "restores" it in pieces and proves nothing changed.
import {
  buildBackupBlob,
  parseBackupText,
  splitIntoPieces,
  mergePieces,
  catalogChecksum,
  countProducts
} from '../src/utils/shopBackup.ts';

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${extra ? ' - ' + extra : ''}`);
  if (!ok) failed++;
};

// 1,600 products with different names and prices, spread over 40 groups, some with photos
const groups = [];
for (let g = 0; g < 40; g++) {
  const items = [];
  for (let i = 0; i < 40; i++) {
    const n = g * 40 + i;
    const photo = n % 4 === 0 ? [`/api/img/${String(n % 50).padStart(40, 'a')}.jpg`] : [];
    items.push({
      id: `item-${n}`,
      groupId: `grp-${g}`,
      name: `Product ${n} – ${['Shirt', 'Kurta', 'Jeans', 'Cap'][n % 4]} नेपाल`,
      price: 199 + ((n * 37) % 4800) + (n % 3 === 0 ? 0.5 : 0),
      imageUrl: photo[0] || 'https://example.com/x.jpg',
      images: photo,
      category: 'shirt',
      gender: 'men',
      createdAt: '2026-11-01T00:00:00.000Z'
    });
  }
  groups.push({ id: `grp-${g}`, name: `Group ${g}`, category: 'shirt', gender: 'men', defaultPrice: 500 + g, items });
}
groups.push({ id: 'grp-empty', name: 'Empty group', category: 'shirt', gender: 'men', defaultPrice: 1, items: [] });

// Fake photo store: every photo is a unique blob of text; one link is "lost" on purpose
const LOST_PHOTO = `/api/img/${'8'.padStart(40, 'a')}.jpg`;
const photoToDataUrl = async (link) => {
  if (link === LOST_PHOTO) return null;
  return `data:image/jpeg;base64,${Buffer.from(link.repeat(40)).toString('base64')}`;
};

const original = JSON.parse(JSON.stringify(groups));
const { blob, stats } = await buildBackupBlob({
  groups,
  header: { app: 'Test', formatVersion: 2 },
  extras: { orders: [], settings: { shopName: 'Test' } },
  photoToDataUrl
});
check('catalog counted', stats.products === 1600 && stats.groups === 41, `${stats.products} products / ${stats.groups} groups`);
check('missing photo is reported, not hidden', stats.photosMissing === 1, `missing=${stats.photosMissing} embedded=${stats.photosEmbedded}`);
check('input catalog was not modified by export', JSON.stringify(groups) === JSON.stringify(original));

const text = await blob.text();
const parsed = parseBackupText(text);
check('backup file parses as JSON', parsed !== null);
check('same number of products', countProducts(parsed.groups) === 1600);
check('checksum recorded in file matches the file contents', parsed.recordedChecksum === catalogChecksum(parsed.groups), parsed.recordedChecksum);

let same = true;
const flatOrig = original.flatMap((g) => g.items);
const flatBack = parsed.groups.flatMap((g) => g.items);
flatOrig.forEach((it, i) => {
  if (it.name !== flatBack[i].name || it.price !== flatBack[i].price || it.id !== flatBack[i].id) same = false;
});
check('every name, price and id identical, same order', same);
check('photos are embedded in the file', flatBack.some((it) => it.imageUrl.startsWith('data:image/jpeg;base64,')));

// "Delete all" then restore in small pieces (tiny limit to force many pieces and split groups)
const batches = splitIntoPieces(parsed.groups, 40_000);
check('upload is split into several pieces', batches.length > 3, `${batches.length} pieces`);
const server = [];
for (const b of batches) mergePieces(server, JSON.parse(JSON.stringify(b)));
check('server rebuilds the same groups', server.length === parsed.groups.length);
check('server checksum equals the backup checksum', catalogChecksum(server) === parsed.recordedChecksum);
check('server rebuilds identical content', JSON.stringify(server) === JSON.stringify(parsed.groups));

// Checksum must notice a changed price or name
const tampered = JSON.parse(JSON.stringify(parsed.groups));
tampered[3].items[5].price += 1;
check('changed price changes checksum', catalogChecksum(tampered) !== parsed.recordedChecksum);
const renamed = JSON.parse(JSON.stringify(parsed.groups));
renamed[3].items[5].name += ' ';
check('changed name changes checksum', catalogChecksum(renamed) !== parsed.recordedChecksum);

// Old (version 1) backup files still open
const v1 = JSON.stringify({ app: 'x', records: { groups: [{ id: 'g', items: [] }], publishedGroups: original.slice(0, 2) } });
check('old v1 file still readable', parseBackupText(v1)?.groups.length === 2);
check('garbage rejected', parseBackupText('not json') === null && parseBackupText('{"records":{}}') === null);

console.log(failed === 0 ? '\nAll checks passed.' : `\n${failed} check(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
