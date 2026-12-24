// Copies the shop name from src/shopConfig.ts into the few files a browser reads BEFORE any code runs
// (the page title, the phone "install" name, the link preview). Run:  npx tsx scripts/apply_shop_config.ts
// With --check it only reports files that do not match (used by the tests); nothing is written.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SHOP } from '../src/shopConfig.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const json = (s: string) => JSON.stringify(s).slice(1, -1);

interface Edit { file: string; what: string; re: RegExp; to: (m: RegExpMatchArray) => string }
const edits: Edit[] = [
  { file: 'index.html', what: 'page title', re: /(<title>)[^<]*(<\/title>)/, to: (m) => `${m[1]}${html(SHOP.appName)} — Online Clothing &amp; Fashion Store in Nepal${m[2]}` },
  { file: 'index.html', what: 'link preview title', re: /(<meta property="og:title" content=")[^"]*(")/, to: (m) => `${m[1]}${html(SHOP.appName)} — Online Clothing &amp; Fashion Store in Nepal${m[2]}` },
  { file: 'index.html', what: 'iPhone home-screen name', re: /(<meta name="apple-mobile-web-app-title" content=")[^"]*(")/, to: (m) => `${m[1]}${html(SHOP.appName)}${m[2]}` },
  { file: 'public/manifest.webmanifest', what: 'install name', re: /("name":\s*")[^"]*(")/, to: (m) => `${m[1]}${json(SHOP.appName)}${m[2]}` },
  { file: 'public/manifest.webmanifest', what: 'install short name', re: /("short_name":\s*")[^"]*(")/, to: (m) => `${m[1]}${json(SHOP.appName)}${m[2]}` },
  { file: 'metadata.json', what: 'app name', re: /("name":\s*")[^"]*(")/, to: (m) => `${m[1]}${json(SHOP.appName)}${m[2]}` },
  { file: 'public/sw.js', what: 'header comment', re: /(\/\/ Web Push(?: & Smart Caching)? Service Worker for )[^\r\n]*/, to: (m) => `${m[1]}${SHOP.appName.replace(/[\r\n]+/g, ' ')}` }
];

/** the files that do not match the config: [{ file, what }] */
export function staticMismatches(): Array<{ file: string; what: string }> {
  const bad: Array<{ file: string; what: string }> = [];
  for (const e of edits) {
    const text = fs.readFileSync(path.join(ROOT, e.file), 'utf8');
    const m = text.match(e.re);
    if (!m) { bad.push({ file: e.file, what: e.what + ' (not found in the file)' }); continue; }
    if (m[0] !== e.to(m)) bad.push({ file: e.file, what: e.what });
  }
  return bad;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes('--check');
  const bad = staticMismatches();
  if (check) {
    if (bad.length) { for (const b of bad) console.log('does not match shopConfig: ' + b.file + ' (' + b.what + ')'); process.exit(1); }
    console.log('all files match src/shopConfig.ts');
  } else {
    const files = new Set(edits.map((e) => e.file));
    for (const f of files) {
      const p = path.join(ROOT, f);
      let text = fs.readFileSync(p, 'utf8');
      for (const e of edits.filter((x) => x.file === f)) text = text.replace(e.re, (...a) => { const m = a.slice(0, -2) as unknown as RegExpMatchArray; return e.to(m); });
      fs.writeFileSync(p, text);
    }
    console.log(bad.length ? 'updated ' + [...new Set(bad.map((b) => b.file))].join(', ') : 'nothing to change: already matches');
  }
}
