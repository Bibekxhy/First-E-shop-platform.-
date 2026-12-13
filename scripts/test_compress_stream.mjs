// A big file streamed with .pipe(res) through the gzip layer must finish (it used to hang forever, leaving a blank page)
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto';
import { gzipMiddleware } from '../src/server/compress.ts';
const f = path.join(os.tmpdir(), 'big-' + Date.now() + '.js');
fs.writeFileSync(f, Array.from({ length: 60000 }, (_, i) => `console.log("line ${i} ${crypto.randomBytes(6).toString('hex')}");`).join('\n'));
const srv = http.createServer((req, res) => { req.path = req.url; gzipMiddleware(req, res, () => { res.setHeader('Content-Type', 'text/javascript'); fs.createReadStream(f).pipe(res); }); });
await new Promise((r) => srv.listen(3302, r));
const got = await new Promise((resolve) => { http.get('http://localhost:3302/', { headers: { 'Accept-Encoding': 'gzip' } }, (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve(Buffer.concat(c))); }); setTimeout(() => resolve(null), 8000); });
const ok = got && zlib.gunzipSync(got).equals(fs.readFileSync(f));
console.log(ok ? 'PASS a ' + (fs.statSync(f).size >> 10) + ' KB streamed file arrives complete and identical' : 'FAIL streamed file hung or arrived damaged');
fs.unlinkSync(f); process.exit(ok ? 0 : 1);
