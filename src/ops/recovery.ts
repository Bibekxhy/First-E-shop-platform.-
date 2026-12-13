// Incident Recovery Coordinator helpers. Only SAFE actions live here.
import fs from 'node:fs';
import path from 'node:path';

/** Removes leftover half-written temp files (".tmp", older than 1 hour) that a crash can leave behind. Never touches anything else. */
export const cleanupTemp = (dataDir: string, now = Date.now()): { removed: number } => {
  let removed = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return;
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) {
      const full = path.join(dir, n);
      try {
        const st = fs.statSync(full);
        if (st.isDirectory()) { if (n !== 'backups') walk(full, depth + 1); }
        else if (n.endsWith('.tmp') && now - st.mtimeMs > 3600_000) { fs.unlinkSync(full); removed++; }
      } catch { /* vanished while scanning */ }
    }
  };
  walk(dataDir, 0);
  return { removed };
};
