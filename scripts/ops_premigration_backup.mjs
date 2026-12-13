#!/usr/bin/env node
// Complete copy of the shop's data folder BEFORE any change to how data is stored.
// Copies everything under DATA_DIR into DATA_DIR/backups/pre-migration-<time>/ with a SHA-256 list, then re-reads and checks it.
// Refuses to overwrite an existing copy. Deletes nothing.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const dataDir = path.resolve(process.env.DATA_DIR || path.resolve(process.cwd(), 'data'));
if (!fs.existsSync(dataDir)) { console.error('No data folder at', dataDir); process.exit(1); }
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
const dest = path.join(dataDir, 'backups', `pre-migration-${stamp}`);
if (fs.existsSync(dest)) { console.error('Refusing to overwrite', dest); process.exit(1); }
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const manifest = {};
const walk = (dir, rel) => {
  for (const n of fs.readdirSync(dir)) {
    const full = path.join(dir, n), r = path.join(rel, n);
    if (full === path.join(dataDir, 'backups')) continue; // do not copy backups into themselves
    const st = fs.statSync(full);
    if (st.isDirectory()) { walk(full, r); continue; }
    fs.mkdirSync(path.dirname(path.join(dest, r)), { recursive: true });
    fs.copyFileSync(full, path.join(dest, r));
    manifest[r] = { bytes: st.size, sha256: sha(full) };
  }
};
fs.mkdirSync(dest, { recursive: true });
walk(dataDir, '');
let bad = 0;
for (const [r, m] of Object.entries(manifest)) if (sha(path.join(dest, r)) !== m.sha256) { bad++; console.error('MISMATCH', r); }
fs.writeFileSync(path.join(dest, 'MANIFEST.json'), JSON.stringify({ createdAt: new Date().toISOString(), files: manifest }, null, 1));
console.log(`${Object.keys(manifest).length} files copied to ${dest}; ${bad ? bad + ' FAILED the check' : 'all verified'}`);
console.log('Rollback: stop the server, copy the files from that folder back into the data folder, start the server.');
process.exit(bad ? 1 : 0);
