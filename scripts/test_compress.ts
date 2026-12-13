import http from 'node:http';
import zlib from 'node:zlib';
import { gzipMiddleware, writeRateLimiter } from '../src/server/compress.ts';

const big = JSON.stringify({ items: Array.from({ length: 500 }, (_, i) => ({ id: i, name: 'Vintage Washed Baggy Pant ' + i })) });
const srv = http.createServer((req: any, res: any) => {
  req.path = (req.url || '').split('?')[0];
  gzipMiddleware(req, res, () => {
    if (req.path === '/big') { res.setHeader('Content-Type', 'application/json'); res.end(big); }
    else if (req.path === '/chunks') { res.setHeader('Content-Type', 'text/html'); res.write(big.slice(0, 2000)); res.write(big.slice(2000)); res.end(); }
    else if (req.path === '/small') { res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true}'); }
    else if (req.path === '/img') { res.setHeader('Content-Type', 'image/png'); res.end(Buffer.alloc(5000, 1)); }
    else if (req.path === '/api/sync/stream') { res.setHeader('Content-Type', 'text/event-stream'); res.write('data: hi\n\n'); res.end(); }
    else { res.statusCode = 404; res.end(); }
  });
});
const get = (path: string, enc?: string) => new Promise<{ headers: any; body: Buffer }>((resolve, reject) => {
  http.get({ port: (srv.address() as any).port, path, headers: enc ? { 'accept-encoding': enc } : {} }, (r) => {
    const parts: Buffer[] = []; r.on('data', (c) => parts.push(c)); r.on('end', () => resolve({ headers: r.headers, body: Buffer.concat(parts) })); r.on('error', reject);
  }).on('error', reject);
});
let fails = 0;
const check = (name: string, ok: boolean) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) fails++; };
srv.listen(0, async () => {
  let r = await get('/big', 'gzip, deflate');
  check('big JSON is gzipped', r.headers['content-encoding'] === 'gzip');
  check('gzipped JSON decodes to the identical body', zlib.gunzipSync(r.body).toString() === big);
  check('it is much smaller', r.body.length < big.length / 4);
  r = await get('/big');
  check('no Accept-Encoding -> plain', !r.headers['content-encoding'] && r.body.toString() === big);
  r = await get('/chunks', 'gzip');
  check('chunked write()+end() also works', r.headers['content-encoding'] === 'gzip' && zlib.gunzipSync(r.body).toString() === big);
  r = await get('/small', 'gzip');
  check('tiny answer left plain and intact', !r.headers['content-encoding'] && r.body.toString() === '{"ok":true}');
  r = await get('/img', 'gzip');
  check('images are not compressed', !r.headers['content-encoding'] && r.body.length === 5000);
  r = await get('/api/sync/stream', 'gzip');
  check('live stream is not compressed', !r.headers['content-encoding'] && r.body.toString().includes('data: hi'));
  srv.close();

  // rate limiter
  const lim = writeRateLimiter(3);
  let blocked = 0; let passed = 0;
  const mk = (method: string) => ({ method, ip: '1.2.3.4' }) as any;
  const res: any = { setHeader() {}, status(c: number) { this.code = c; return this; }, json() { blocked++; } };
  for (let i = 0; i < 6; i++) lim(mk('POST'), res, () => { passed++; });
  check('write limiter: first 3 pass, rest blocked', passed === 3 && blocked === 3);
  let getPassed = 0; for (let i = 0; i < 50; i++) lim(mk('GET'), res, () => { getPassed++; });
  check('GET requests are never limited', getPassed === 50);
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
});
