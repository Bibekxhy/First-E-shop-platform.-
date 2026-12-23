#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const DIST_ASSETS = path.join(DIST_DIR, 'assets');
const STAGING_DIR = path.join(ROOT, 'dist-staging');
const STAGING_ASSETS = path.join(STAGING_DIR, 'assets');
const MANIFEST_PATH = path.join(DIST_DIR, '.chunk-generations.json');

const MAX_GENERATIONS = 3;
const MAX_AGE_MS = 72 * 60 * 60 * 1000;
// Match Vite-emitted content-hashed bundles only (never touch static images/icons/fonts)
const HASHED_ASSET_RE = /-[A-Za-z0-9_-]{6,}\.(?:js|mjs|css)(?:\.map)?$/;
// Entry files swapped last so index.html never points at a chunk not yet on disk
const SWAP_LAST = new Set(['index.html', 'sw.js', 'manifest.webmanifest']);

function removeDirSafe(dir) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function atomicCopyFile(src, dest) {
  ensureDir(path.dirname(dest));
  const tmp = `${dest}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  fs.copyFileSync(src, tmp);
  fs.renameSync(tmp, dest);
}

function copyTree(srcDir, destDir, skipTopLevelNames = new Set()) {
  if (!fs.existsSync(srcDir)) return;
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (skipTopLevelNames.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      ensureDir(destPath);
      copyTree(srcPath, destPath);
    } else if (entry.isFile()) {
      atomicCopyFile(srcPath, destPath);
    }
  }
}

function readManifest() {
  try {
    if (!fs.existsSync(MANIFEST_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    if (!Array.isArray(parsed?.generations)) return [];
    return parsed.generations.filter(
      (g) => g && typeof g.at === 'number' && Array.isArray(g.files)
    );
  } catch {
    return [];
  }
}

function writeManifest(generations) {
  ensureDir(DIST_DIR);
  const tmp = `${MANIFEST_PATH}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify({ generations }, null, 2));
  fs.renameSync(tmp, MANIFEST_PATH);
}

function main() {
  removeDirSafe(STAGING_DIR);

  const viteBin = path.join(ROOT, 'node_modules', '.bin', 'vite');
  const buildArgs = ['build', '--outDir', 'dist-staging'];
  const result = fs.existsSync(viteBin)
    ? spawnSync(viteBin, buildArgs, { cwd: ROOT, stdio: 'inherit' })
    : spawnSync('npx', ['vite', ...buildArgs], { cwd: ROOT, stdio: 'inherit' });

  if (result.status !== 0) {
    removeDirSafe(STAGING_DIR);
    process.exit(result.status ?? 1);
  }

  if (!fs.existsSync(STAGING_DIR)) {
    console.error('[build_atomic] Staging directory missing after Vite build.');
    process.exit(1);
  }

  const now = Date.now();
  const currentHashedFiles = fs.existsSync(STAGING_ASSETS)
    ? fs
        .readdirSync(STAGING_ASSETS, { withFileTypes: true })
        .filter((e) => e.isFile() && HASHED_ASSET_RE.test(e.name))
        .map((e) => e.name)
    : [];

  // First build (or after `npm run clean`): move staging straight into place.
  if (!fs.existsSync(DIST_DIR)) {
    fs.renameSync(STAGING_DIR, DIST_DIR);
    writeManifest([{ at: now, files: currentHashedFiles }]);
    return;
  }

  // Subsequent builds: publish atomically WITHOUT wiping dist/assets/ mid-flight
  ensureDir(DIST_ASSETS);

  // 1) Copy all hashed & static assets into dist/assets/ first (via temp+rename per file)
  if (fs.existsSync(STAGING_ASSETS)) {
    copyTree(STAGING_ASSETS, DIST_ASSETS);
  }

  // 2) Copy remaining non-entry files (guide/, icons, theme-init.js, etc.)
  copyTree(STAGING_DIR, DIST_DIR, new Set(['assets', ...SWAP_LAST]));

  // 3) Swap entry files LAST so HTML never references a chunk not yet on disk
  for (const name of SWAP_LAST) {
    const src = path.join(STAGING_DIR, name);
    if (fs.existsSync(src)) {
      atomicCopyFile(src, path.join(DIST_DIR, name));
    }
  }

  // 4) Record generation and prune old hashed JS/CSS chunks beyond MAX_GENERATIONS / MAX_AGE_MS
  let prevGenerations = readManifest();
  if (prevGenerations.length === 0) {
    const existingHashed = fs
      .readdirSync(DIST_ASSETS, { withFileTypes: true })
      .filter((e) => e.isFile() && HASHED_ASSET_RE.test(e.name) && !currentHashedFiles.includes(e.name))
      .map((e) => e.name);
    if (existingHashed.length > 0) {
      prevGenerations = [{ at: now, files: existingHashed }];
    }
  }
  const nextGenerations = [
    { at: now, files: currentHashedFiles },
    ...prevGenerations.filter((g) => now - g.at <= MAX_AGE_MS)
  ].slice(0, MAX_GENERATIONS);

  const keepSet = new Set();
  for (const gen of nextGenerations) {
    for (const f of gen.files) {
      if (typeof f === 'string') keepSet.add(f);
    }
  }

  let pruned = 0;
  for (const entry of fs.readdirSync(DIST_ASSETS, { withFileTypes: true })) {
    if (!entry.isFile() || !HASHED_ASSET_RE.test(entry.name)) continue;
    if (keepSet.has(entry.name)) continue;
    try {
      const fullPath = path.join(DIST_ASSETS, entry.name);
      const stat = fs.statSync(fullPath);
      // Safety floor: only delete chunks not in the current/recent manifest AND older than 10 minutes
      if (now - stat.mtimeMs > 10 * 60 * 1000) {
        fs.unlinkSync(fullPath);
        pruned += 1;
      }
    } catch {
      // ignore concurrent unlink
    }
  }

  writeManifest(nextGenerations);
  removeDirSafe(STAGING_DIR);

  if (pruned > 0) {
    console.log(`[build_atomic] Published atomically; kept ${keepSet.size} recent chunks, pruned ${pruned} old chunks.`);
  }
}

main();
