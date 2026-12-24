import zlib from 'node:zlib';

/**
 * gzip for text answers (JSON, HTML, JS, CSS, SVG). Shop data and the app bundle shrink 5-10x,
 * which is the cheapest way to cut bandwidth and load time. Pictures, the live-update stream and
 * tiny answers are left alone. Written with Node's own zlib so no extra package is needed.
 */
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|x-javascript|xml|manifest\+json|xhtml\+xml)|image\/svg\+xml)/i;
const MIN_BYTES = 1024;

export function gzipMiddleware(req: any, res: any, next: () => void) {
  const accept = String(req.headers['accept-encoding'] || '');
  if (req.method === 'HEAD' || !/\bgzip\b/i.test(accept)) return next();
  const pathStr = String(req.path || req.url || '');
  if (pathStr === '/api/sync/stream') return next(); // live stream must flush every message instantly
  if (pathStr.startsWith('/@') || pathStr.startsWith('/src/') || pathStr.startsWith('/node_modules/') || pathStr.startsWith('/vite/')) {
    return next();
  }

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const origWriteHead = res.writeHead ? res.writeHead.bind(res) : null;
  let gz: zlib.Gzip | null = null;
  let decided = false;

  const decide = () => {
    if (decided) return;
    decided = true;
    if (res.headersSent) return;
    const type = String(res.getHeader('Content-Type') || '');
    const len = Number(res.getHeader('Content-Length'));
    const status = res.statusCode;
    if (
      res.getHeader('Content-Encoding') ||
      status === 204 || status === 304 || status < 200 ||
      !COMPRESSIBLE.test(type) ||
      /no-transform/i.test(String(res.getHeader('Cache-Control') || '')) ||
      (Number.isFinite(len) && len < MIN_BYTES)
    ) return;
    try {
      gz = zlib.createGzip({ level: 5 });
      res.setHeader('Content-Encoding', 'gzip');
      res.removeHeader('Content-Length');
      const vary = String(res.getHeader('Vary') || '');
      if (!/accept-encoding/i.test(vary)) res.setHeader('Vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
      const etag = res.getHeader('ETag');
      if (typeof etag === 'string' && !etag.startsWith('W/')) res.setHeader('ETag', `W/${etag}`);
      gz.on('data', (c) => origWrite(c));
      // A file streamed with .pipe(res) pauses when res.write() returns false and waits for res to say 'drain'.
      // The compressor is a separate stream, so pass ITS drain on to res; otherwise big files (the app bundle) hang forever.
      gz.on('drain', () => res.emit('drain'));
      res.on('close', () => { try { gz?.destroy(); } catch { /* already closed */ } });
      gz.on('end', () => origEnd());
      gz.on('error', () => { try { origEnd(); } catch { /* connection already gone */ } });
    } catch {
      gz = null;
    }
  };

  if (origWriteHead) {
    res.writeHead = (...args: any[]) => {
      decide();
      return origWriteHead(...args);
    };
  }

  res.write = (chunk: any, ...rest: any[]) => {
    decide();
    return gz ? gz.write(chunk, ...(rest as [any])) : origWrite(chunk, ...rest);
  };
  res.end = (chunk?: any, ...rest: any[]) => {
    if (typeof chunk === 'function') { chunk = undefined; }
    decide();
    if (!gz) return origEnd(chunk, ...rest);
    // a body this small is not worth compressing after all (headers were not sent yet, so undo)
    if (chunk != null && !res.headersSent && Buffer.byteLength(chunk) < MIN_BYTES && !gz.writableLength) {
      try { res.removeHeader('Content-Encoding'); } catch {}
      gz.removeAllListeners();
      gz = null;
      return origEnd(chunk, ...rest);
    }
    if (chunk != null) gz.write(chunk);
    gz.end();
    return res;
  };
  next();
}

export interface WriteRateLimiterOptions {
  skipPaths?: RegExp;
  getSessionKey?: (req: any) => string | null;
  maxEntries?: number;
}

let globalWriteRateLimiterOpts: WriteRateLimiterOptions = {};
export function configureWriteRateLimiter(opts: WriteRateLimiterOptions) {
  globalWriteRateLimiterOpts = { ...globalWriteRateLimiterOpts, ...opts };
}

/**
 * Generous limit on WRITE requests (orders, logins, uploads...). Authenticated users get their own
 * per-session bucket so thousands of mobile shoppers behind shared carrier NAT (CGNAT) never
 * throttle each other, while unauthenticated/IP traffic remains bounded.
 */
export function writeRateLimiter(maxPerMinute = 300, opts?: WriteRateLimiterOptions) {
  const hits = new Map<string, { n: number; reset: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, 60_000).unref?.();
  return (req: any, res: any, next: () => void) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const skipRe = opts?.skipPaths ?? globalWriteRateLimiterOpts.skipPaths;
    const reqPath = String(req.path || req.url || '').split('?')[0];
    if (skipRe && skipRe.test(reqPath)) return next();

    const baseLimit = Number(process.env.WRITE_RATE_LIMIT) > 0 ? Number(process.env.WRITE_RATE_LIMIT) : maxPerMinute;
    const now = Date.now();
    const getSessKey = opts?.getSessionKey ?? globalWriteRateLimiterOpts.getSessionKey;
    const sessKey = getSessKey ? getSessKey(req) : null;
    const key = sessKey || ('ip:' + String(req.ip || req.socket?.remoteAddress || 'unknown'));
    // Unauthenticated visitors behind shared carrier NAT (CGNAT) towers share one public IP; give IP buckets 2x headroom in production when session bucketing is active
    const effectiveLimit = !sessKey && Boolean(getSessKey) && maxPerMinute >= 300 && !(Number(process.env.WRITE_RATE_LIMIT) > 0) ? baseLimit * 2 : baseLimit;

    let h = hits.get(key);
    if (!h || h.reset < now) {
      const cap = opts?.maxEntries ?? globalWriteRateLimiterOpts.maxEntries ?? 50_000;
      if (!h && hits.size >= cap) {
        for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
        while (hits.size >= cap) {
          const oldest = hits.keys().next().value;
          if (oldest === undefined) break;
          hits.delete(oldest);
        }
      }
      h = { n: 0, reset: now + 60_000 };
      hits.set(key, h);
    }
    h.n += 1;
    const remaining = Math.max(0, effectiveLimit - h.n);
    const resetUnix = Math.ceil(h.reset / 1000);
    if (typeof res.setHeader === 'function') {
      res.setHeader('X-RateLimit-Limit', String(effectiveLimit));
      res.setHeader('X-RateLimit-Remaining', String(remaining));
      res.setHeader('X-RateLimit-Reset', String(resetUnix));
    }
    if (h.n > effectiveLimit) {
      res.setHeader('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      return res.status(429).json({ ok: false, error: 'Too many requests. Please wait a minute and try again.' });
    }
    next();
  };
}
