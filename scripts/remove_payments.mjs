// Removes the online-payments feature completely and leaves everything else exactly as it was.
// Usage: node scripts/remove_payments.mjs        (then run the tests and commit)
// It deletes src/payments/, scripts/test_payments.mjs, PAYMENTS.md and every single line that carries the marker "[payments]".
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const skip = new Set(['node_modules', '.git', 'dist', 'data']);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => skip.has(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
for (const rel of ['src/payments', 'scripts/test_payments.mjs', 'PAYMENTS.md']) fs.rmSync(path.join(root, rel), { recursive: true, force: true });
let n = 0;
for (const f of walk(root)) {
  if (!/\.(ts|tsx|mjs|js|json|md|example)$/.test(f) && !f.endsWith('.env.example')) continue;
  if (f.endsWith('remove_payments.mjs')) continue;
  const txt = fs.readFileSync(f, 'utf8');
  if (!txt.includes('[payments]')) continue;
  const out = txt.split('\n').filter((l) => !l.includes('[payments]')).join('\n');
  fs.writeFileSync(f, out); n++; console.log('cleaned', path.relative(root, f));
}
fs.rmSync(path.join(root, 'scripts/remove_payments.mjs'), { force: true });
console.log(`Payments removed (${n} file(s) cleaned). Run: npm run build && your tests, then commit.`);
