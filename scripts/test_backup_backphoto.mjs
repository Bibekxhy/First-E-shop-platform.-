// The product backup file embeds BOTH photos of a front/back product, and reading it back keeps the back photo
import { buildBackupBlob, parseBackupText } from '../src/utils/shopBackup.ts';
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const groups = [{ id: 'g', name: 'G', category: 'men', gender: 'men', defaultPrice: 5, items: [{ id: 'p', name: 'T', price: 5, imageUrl: '/api/img/front.jpg', images: ['/api/img/front.jpg'], backImages: ['/api/img/back.jpg'] }] }];
const { blob, stats } = await buildBackupBlob({ groups, header: { formatVersion: 2 }, extras: {}, photoToDataUrl: async (l) => 'data:image/jpeg;base64,' + Buffer.from(l).toString('base64') });
const text = await blob.text();
const parsed = parseBackupText(text);
const it = parsed?.groups?.[0]?.items?.[0];
ok(stats.photosEmbedded === 2 && stats.photosMissing === 0, 'both photos were embedded (' + stats.photosEmbedded + ')');
ok(it?.backImages?.[0]?.startsWith('data:image/jpeg;base64,') && it?.images?.[0]?.startsWith('data:image/jpeg;base64,'), 'file holds the front and the back photo');
ok(it.backImages[0] !== it.images[0], 'front and back are different');
process.exit(bad ? 1 : 0);
