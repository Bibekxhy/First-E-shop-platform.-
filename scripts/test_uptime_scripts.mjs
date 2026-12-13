// Tests the uptime check and the alert scripts (scripts/ci/uptime_check.sh, uptime_alert.sh) against a fake shop and a fake `gh`.
// Nothing leaves this machine. Run: node scripts/test_uptime_scripts.mjs
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) pass++; else { fail++; console.log('FAIL', n, x); } };
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'uptime-'));
// fake gh: remembers one open issue in a file and logs every call
const GH = path.join(T, 'gh');
fs.writeFileSync(GH, `#!/usr/bin/env bash
echo "$@" >> "${T}/gh.log"
case "$1 $2" in
  "issue list") [ -f "${T}/open" ] && echo 7 ;;
  "issue create") echo 7 > "${T}/open"; echo https://example.test/issues/7 ;;
  "issue close") rm -f "${T}/open" ;;
esac
exit 0
`, { mode: 0o755 });
let mode = 'up';
const srv = http.createServer((req, res) => {
  if (mode === 'down') { res.statusCode = 503; return res.end('bad gateway'); }
  if (req.url === '/api/health') return res.end('{"status":"ok"}');
  res.setHeader('content-type', 'text/html'); res.end('<html><body><div id="root"></div></body></html>');
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${srv.address().port}`;
// async on purpose: the fake shop runs in this same process and must keep answering while the script runs
const run = (script, env) => new Promise((resolve) => { const p = spawn('bash', [path.join(ROOT, 'scripts/ci', script)], { env: { PATH: process.env.PATH, RUNNER_TEMP: T, UPTIME_RETRY_WAIT: '0', UPTIME_TEST: '1', ...env }, stdio: 'ignore' }); p.on('close', (status) => resolve({ status })); });
const check = async (env) => { const outFile = path.join(T, 'out'); fs.rmSync(outFile, { force: true }); const r = await run('uptime_check.sh', { GITHUB_OUTPUT: outFile, ...env }); const o = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : ''; return { code: r.status, result: /^result=(.*)$/m.exec(o)?.[1], detail: /^detail=(.*)$/m.exec(o)?.[1] || '' }; };
const alert = async (result, detail = '') => run('uptime_alert.sh', { RESULT: result, DETAIL: detail, SHOP_URL: URL_, REPO: 'o/r', OWNER: 'o', RUN_URL: 'https://example.test/run', GH_BIN: GH });
const calls = () => (fs.existsSync(path.join(T, 'gh.log')) ? fs.readFileSync(path.join(T, 'gh.log'), 'utf8') : '');
const clear = () => { fs.rmSync(path.join(T, 'gh.log'), { force: true }); };

// the check
let c = await check({});
ok(c.code === 0 && c.result === 'skipped', 'no SHOP_URL: skipped, not an alarm', JSON.stringify(c));
c = await check({ SHOP_URL: 'http://example.com' });
ok(c.code === 1 && c.result === 'down', 'an address that is not https is refused', JSON.stringify(c));
c = await check({ SHOP_URL: 'https://a b.example' });
ok(c.code === 1, 'an address with a space is refused');
mode = 'up'; c = await check({ SHOP_URL: URL_ });
ok(c.code === 0 && c.result === 'up', 'a healthy shop is "up"', JSON.stringify(c));
mode = 'down'; c = await check({ SHOP_URL: URL_ });
ok(c.code === 1 && c.result === 'down' && /503/.test(c.detail), 'a shop answering 503 is "down" with the reason', JSON.stringify(c));
c = await check({ SHOP_URL: 'http://127.0.0.1:1' });
ok(c.code === 1 && c.result === 'down', 'a shop that does not answer at all is "down"', JSON.stringify(c));

// the alert
clear(); fs.rmSync(path.join(T, 'open'), { force: true });
await alert('skipped'); ok(calls() === '', 'skipped: no call to GitHub');
await alert('up'); ok(!/issue (create|close|comment)/.test(calls()), 'up with no open alert: nothing to do');
clear(); await alert('down', 'health 503'); ok(/issue create/.test(calls()) && /--assignee o/.test(calls()) && /shop-down/.test(calls()), 'down: opens one alert issue for the owner', calls());
clear(); await alert('down', 'health 503'); ok(/issue comment 7/.test(calls()) && !/issue create/.test(calls()), 'still down: comments on the same issue, no second one', calls());
clear(); await alert('up'); ok(/issue comment 7/.test(calls()) && /issue close 7/.test(calls()), 'back up: says so and closes the issue', calls());
clear(); await alert('up'); ok(!/issue (create|close)/.test(calls()), 'up again: stays quiet');

srv.close(); fs.rmSync(T, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
