// Makes a clean copy of the committed code for another shop or for a buyer: NO git history (so old files, screenshots and
// commit messages do not travel with it), no data/, no .env, no editor/AI tool folders. Usage:
//   node scripts/export_clean_copy.mjs ../new-shop-folder
// Then follow NEW_SHOP.md (edit src/shopConfig.ts, brand pictures, the items this script lists at the end).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const target = process.argv[2];
if (!target) { console.error('Usage: node scripts/export_clean_copy.mjs <new folder>'); process.exit(1); }
const dest = path.resolve(target);
if (fs.existsSync(dest) && fs.readdirSync(dest).length) { console.error('Refusing: ' + dest + ' exists and is not empty.'); process.exit(1); }
fs.mkdirSync(dest, { recursive: true });

// 1. exactly the committed files of HEAD (git archive respects .gitignore: data/, .env, node_modules never travel)
const tar = execFileSync('git', ['archive', '--format=tar', 'HEAD'], { maxBuffer: 1 << 30 });
execFileSync('tar', ['-x', '-C', dest], { input: tar });
// 2. tool folders that belong to the person who built it, not to the shop
for (const p of ['.claude']) fs.rmSync(path.join(dest, p), { recursive: true, force: true });

// 3. a new history with one neutral commit
const git = (...a) => execFileSync('git', a, { cwd: dest, encoding: 'utf8' });
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'Shop project');
git('config', 'user.email', 'noreply@example.com');
git('add', '-A');
git('commit', '-q', '-m', 'Initial commit: clean copy of the shop code (no earlier history)');
const files = git('ls-files').split('\n').filter(Boolean);
console.log('Clean copy: ' + dest + '\n  ' + files.length + ' files, 1 commit, no earlier history.');

// 4. what still belongs to the FIRST shop and must be changed (or checked) in the new one
const FIRST_SHOP = ['store-1f3d0', 'nepaleshop.ai.studio', 'bibeksite.ai.studio', 'shags8921', 'trendwear', 'TrendWear', 'Trend Ware', 'Bibek'];
const hits = new Map();
let fixtureFiles = 0;
for (const f of files) {
  if (/\.(png|jpg|jpeg|webp|ico|wav|mp3|woff2?)$/i.test(f) || f === 'package-lock.json') continue;
  if (/^scripts\/(test_|rehearsal_|verify)/.test(f)) { try { const t = fs.readFileSync(path.join(dest, f), 'utf8'); if (FIRST_SHOP.some((k) => t.includes(k))) fixtureFiles++; } catch { /* binary */ } continue; } // test fixtures use the old shop name as sample data: harmless
  let t; try { t = fs.readFileSync(path.join(dest, f), 'utf8'); } catch { continue; }
  for (const k of FIRST_SHOP) if (t.includes(k)) { if (!hits.has(f)) hits.set(f, new Set()); hits.get(f).add(k); }
}
console.log('\nStill mentions the first shop (change these for the new shop, or check they are harmless):');
for (const [f, ks] of [...hits].sort()) console.log('  ' + f + '  ->  ' + [...ks].join(', '));
const pics = ['public/assets/logo-192.png', 'public/assets/logo-512.png', 'public/assets/chatbot-mascot.png', 'public/assets/sale-banner.jpg', 'public/favicon.ico', 'favicon.ico'].filter((p) => fs.existsSync(path.join(dest, p)));
console.log('  (' + fixtureFiles + ' test files also use the old shop name as sample data; that is harmless)');
console.log('\nBrand pictures to replace: ' + pics.join(', ') + ', and everything in public/assets/icons');
console.log('\nNext: edit src/shopConfig.ts, run  npx tsx scripts/apply_shop_config.ts , then follow NEW_SHOP.md');
