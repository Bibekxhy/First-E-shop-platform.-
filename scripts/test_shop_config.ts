// The shop's own names live in ONE file (src/shopConfig.ts). This checks that (1) the files a browser reads first match it,
// (2) none of its values is typed again anywhere else in the code, and (3) it is complete and sensible.
import fs from 'node:fs';
import path from 'node:path';
import { SHOP } from '../src/shopConfig.ts';
import { staticMismatches } from './apply_shop_config.ts';
let f = 0; const ok = (c: boolean, m: string) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) f++; };

const bad = staticMismatches();
ok(bad.length === 0, 'index.html, manifest, metadata.json and sw.js match the shop name in shopConfig' + (bad.length ? ' (' + bad.map((b) => b.file + ': ' + b.what).join('; ') + '). To fix: put the name you want in src/shopConfig.ts (appName), then run: npx tsx scripts/apply_shop_config.ts' : ''));

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const files: string[] = [path.join(ROOT, 'server.ts')];
const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name)) files.push(p); } };
walk(path.join(ROOT, 'src'));
const cfgFile = path.join(ROOT, 'src', 'shopConfig.ts');
const values = [SHOP.appName, SHOP.shopName, SHOP.fallbackShopName, SHOP.whatsapp, SHOP.tiktokFb, SHOP.chatbotTitle, SHOP.chatbotReferer, SHOP.integrationName, SHOP.integrationApiTitle, SHOP.credentialsFolder, SHOP.phone, SHOP.defaultDeliveryPhone].filter((v) => v.length >= 6);
const stray: string[] = [];
for (const file of files) {
  if (file === cfgFile) continue;
  const text = fs.readFileSync(file, 'utf8');
  for (const v of values) if (text.includes(v)) stray.push(path.relative(ROOT, file) + ' has "' + v + '"');
}
ok(stray.length === 0, 'no shop name, number or address from shopConfig is typed again in the code' + (stray.length ? ': ' + stray.slice(0, 5).join('; ') : ''));

ok(Object.values(SHOP).every((v) => (Array.isArray(v) ? v.every((x) => typeof x === 'string' && x) : typeof v === 'string' && v.trim().length > 0 || v === '')), 'every setting in shopConfig is filled in with text');
ok(['appName', 'shopName', 'fallbackShopName', 'integrationName', 'credentialsFolder'].every((k) => String((SHOP as any)[k]).trim().length > 0), 'the names that must never be empty are not empty');
ok(/^[A-Za-z0-9._-]+$/.test(SHOP.credentialsFolder), 'the credentials folder name is a plain folder name (' + SHOP.credentialsFolder + ')');
console.log(f ? 'FAILED' : 'all passed'); process.exit(f ? 1 : 0);
