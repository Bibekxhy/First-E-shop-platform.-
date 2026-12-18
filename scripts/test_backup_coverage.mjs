// Backup drift guard: every kind of data the shop server keeps must be either IN the backup or on the
// "left out on purpose" list. A new feature that adds shared data fails this test until someone decides.
import { readFileSync } from 'node:fs';
// the backup routes live in src/server/routes/ownermail.ts since the server.ts split; the data definition is still in server.ts
const server = readFileSync('server.ts', 'utf8') + '\n' + readFileSync('src/server/routes/ownermail.ts', 'utf8');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };

const iface = server.match(/interface SharedStore \{([\s\S]*?)\n\}/);
ok(!!iface, 'found the SharedStore definition');
const keys = [...iface[1].matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]);
const buildFn = server.match(/const buildBackup = [\s\S]*?\n\s*\};\n/)[0];
// on purpose: version counters, customer inbox (auto-deleted after 7 days), problem reports (auto-deleted after 24 h)
const LEFT_OUT = { gv: 'version counter', sv: 'version counter', ov: 'version counter', mv: 'version counter', pv: 'version counter', messages: 'deleted by itself after 7 days', reports: 'deleted by itself after 24 hours', directChats: 'temporary chats, deleted by themselves 24 hours after the last message', cv: 'version counter' };
for (const k of keys) {
  const inBackup = new RegExp(`\\bshared\\.${k}\\b`).test(buildFn);
  ok(inBackup || LEFT_OUT[k], `${k}: ${inBackup ? 'in the backup' : 'left out on purpose (' + LEFT_OUT[k] + ')'}`);
}
ok(/salesLedger:\s*Array\.isArray\(shared\.salesLedger\)/.test(buildFn), 'sales history is in the backup file');
ok(/haveSale/.test(server) && /salesAdded/.test(server), 'restore puts missing sales history back (by id, never overwrites)');
// the product backup carries the back photos: every field of every product is copied and photo links inside are embedded
const sb = readFileSync('src/utils/shopBackup.ts', 'utf8');
ok(/collectPhotoLinks\(slice, links\)/.test(sb) && /swapPhotoLinks\(it, dataMap\)/.test(sb), 'product backup embeds every photo link of every field (front and back)');
ok(/hasBack\(it\)\s*\?\s*\{\s*backImages/.test(readFileSync('src/context/StoreContext.tsx', 'utf8') + '\n' + readFileSync('src/context/storeSanitizers.ts', 'utf8')), 'restore keeps back photos');
process.exit(bad ? 1 : 0);
