/**
 * Serves the built app with in-memory gzip and browser caching (JSON answers are compressed by src/server/compress.ts).
 * Everything falls back to the normal behaviour when the browser does not accept gzip.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Request, Response, NextFunction, RequestHandler } from 'express';

const accepts = (req: Request) => /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json'
};

/**
 * Serves the built app (dist) with gzip (kept in memory) and caching: files in /assets have a hash in their name so they are
 * cached for a year; the page itself (index.html) is always re-checked so a new version shows up at once.
 * Anything else (photos, icons) is left to express.static.
 */
export const staticGzip = (dir: string): RequestHandler => {
  const root = path.resolve(dir);
  const cache = new Map<string, { sig: string; gz: Buffer }>();
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let rel: string;
    try { rel = decodeURIComponent(req.path); } catch { return next(); }
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep)) return next();
    const ext = path.extname(file).toLowerCase();
    const type = TYPES[ext];
    if (!type) return next();
    let st: fs.Stats;
    try { st = fs.statSync(file); if (!st.isFile()) return next(); } catch { return next(); }
    const sig = `${st.size}-${Math.floor(st.mtimeMs)}`;
    const etag = `W/"${sig}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (req.headers['if-none-match'] === etag) { res.status(304).end(); return; }
    try {
      let body: Buffer;
      if (accepts(req) && ext !== '.map' && st.size > 512) {
        let c = cache.get(file);
        if (!c || c.sig !== sig) { c = { sig, gz: zlib.gzipSync(fs.readFileSync(file), { level: 6 }) }; cache.set(file, c); }
        res.setHeader('Content-Encoding', 'gzip');
        body = c.gz;
      } else body = fs.readFileSync(file);
      res.setHeader('Content-Length', String(body.length));
      if (req.method === 'HEAD') { res.end(); return; }
      res.end(body);
    } catch { next(); }
  };
};
