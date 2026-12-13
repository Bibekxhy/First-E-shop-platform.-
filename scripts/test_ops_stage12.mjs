// Mail Setup Inspector: Gmail + 16-letter App Password check with progress and diagnosis
import { createMailSetup, precheck, diagnoseSmtpError, normalizeAppPassword } from '../src/ops/mailSetup.ts';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GOOD = 'abcdefghijklmnop';
const mkProbe = (o = {}) => ({
  lookup: async () => ['142.250.0.1'], tcp: async () => {}, verify: async () => {}, send: async () => {}, ...o
});
async function runJob(probe, email, code, applyFn) {
  const applied = [];
  const ms = createMailSetup({ smtp: probe, apply: applyFn || ((e, p) => { applied.push([e, p]); }) });
  const s = ms.start(email, code);
  if (!s.ok) return { s, applied };
  const seen = [];
  for (let i = 0; i < 200; i++) { const j = ms.get(s.id); seen.push(j.percent); if (j.state !== 'running') return { s, j, applied, seen }; await sleep(5); }
  return { s, j: ms.get(s.id), applied, seen };
}

console.log('A. input checks (no network)');
ok(normalizeAppPassword('ABCD efgh-ijkl mnop') === GOOD, 'spaces/dashes/case are ignored');
ok(precheck('a@gmail.com', 'abcd efgh ijkl mnop') === null, 'a good pair passes');
ok(precheck('', GOOD).code === 'no-email', 'missing email');
ok(precheck('a@yahoo.com', GOOD).code === 'not-gmail', 'non-Gmail is explained');
ok(precheck('a@gmail.com', '').code === 'no-code', 'missing code');
ok(precheck('a@gmail.com', 'MyRealPass123').code === 'looks-like-normal-password', 'normal password with digits is recognised');
ok(precheck('a@gmail.com', 'abcdefghijkl').code === 'wrong-length' && /12 letters/.test(precheck('a@gmail.com', 'abcdefghijkl').title), 'short code: says how many letters');
ok(precheck('a@gmail.com', GOOD + 'xx').code === 'wrong-length', 'long code');

console.log('B. error diagnosis');
ok(diagnoseSmtpError({ code: 'EAUTH', responseCode: 535, response: '535-5.7.8 Username and Password not accepted' }, 'login').code === 'bad-code', 'Google 535 = code rejected');
ok(diagnoseSmtpError({ responseCode: 534, response: '534-5.7.9 Application-specific password required. InvalidSecondFactor' }, 'login').code === 'needs-app-password', '534 = App Password required / 2-step off');
ok(diagnoseSmtpError({ response: '534 5.7.14 Please log in via your web browser' }, 'login').code === 'google-security-block', 'web login required = security block');
ok(diagnoseSmtpError({ code: 'ETIMEDOUT', message: 'Connection timeout' }, 'login').code === 'network-timeout', 'timeout is not blamed on the code');
ok(diagnoseSmtpError({ response: '454-4.7.0 Too many login attempts' }, 'login').code === 'too-many-attempts', 'too many attempts');
ok(diagnoseSmtpError({ response: '550 5.4.5 Daily sending quota exceeded' }, 'send').code === 'send-limit', 'send quota');
ok(diagnoseSmtpError(new Error('x'), 'dns').blame === 'network' && diagnoseSmtpError(new Error('x'), 'connect').blame === 'network', 'dns/connect blamed on the network');
ok(diagnoseSmtpError(new Error('weird'), 'login').code === 'unknown', 'unknown error still gives a message');

console.log('C. full run');
{
  const r = await runJob(mkProbe(), 'Shop@Gmail.com', 'abcd efgh ijkl mnop');
  ok(r.j.state === 'done' && r.j.percent === 100, 'everything right → done at 100%');
  ok(r.applied.length === 1 && r.applied[0][0] === 'shop@gmail.com' && r.applied[0][1] === GOOD, 'saved once, lower-cased address, clean code');
  ok(r.seen.every((v, i, a) => i === 0 || v >= a[i - 1]), 'percent never goes backwards');
  ok(!JSON.stringify(r.j).includes(GOOD), 'the code is never in what the browser can read');
  ok(r.j.steps.every((s) => s.ok === true), 'all 6 steps ticked');
}
console.log('D. failures save NOTHING and say why');
{
  const r = await runJob(mkProbe({ verify: async () => { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535, response: '535 5.7.8 Username and Password not accepted' }); } }), 'a@gmail.com', GOOD);
  ok(r.j.state === 'failed' && r.j.diagnosis.code === 'bad-code' && r.applied.length === 0, 'wrong code → failed, diagnosis bad-code, nothing saved');
  ok(r.j.steps[3].ok === false && r.j.percent < 100, 'the failed step is the login one');
}
{
  const r = await runJob(mkProbe({ tcp: async () => { throw new Error('blocked'); } }), 'a@gmail.com', GOOD);
  ok(r.j.diagnosis.code === 'network-blocked' && r.applied.length === 0, 'blocked network is not blamed on the code');
}
{
  let ports = [];
  const r = await runJob(mkProbe({ tcp: async (h, p) => { ports.push(p); if (p === 587) throw new Error('x'); }, verify: async (u, pw, port) => { ports.push('v' + port); } }), 'a@gmail.com', GOOD);
  ok(r.j.state === 'done' && ports.includes('v465'), 'port 587 closed → falls back to 465 and still works');
}
{
  const r = await runJob(mkProbe({ lookup: async () => { throw new Error('ENOTFOUND'); } }), 'a@gmail.com', GOOD);
  ok(r.j.diagnosis.code === 'network-dns', 'dns failure explained');
}
{
  const r = await runJob(mkProbe({ send: async () => { throw new Error('550 5.4.5 Daily user sending quota exceeded'); } }), 'a@gmail.com', GOOD);
  ok(r.j.diagnosis.code === 'send-limit' && r.applied.length === 0, 'test message failing keeps the old email');
}
{
  const r = await runJob(mkProbe(), 'a@gmail.com', GOOD, () => { throw new Error('ENOSPC'); });
  ok(r.j.state === 'failed' && r.j.diagnosis.code === 'save-failed', 'save failure reported, not shown as success');
}
{
  const r = await runJob(mkProbe(), 'a@gmail.com', 'Password123456');
  ok(r.j.state === 'failed' && r.j.diagnosis.code === 'looks-like-normal-password', 'normal password rejected before touching Google');
}
console.log('E. abuse limits');
{
  const ms = createMailSetup({ smtp: mkProbe({ verify: () => new Promise(() => {}) }), apply: () => {} });
  const a = ms.start('a@gmail.com', GOOD); const b = ms.start('a@gmail.com', GOOD);
  ok(a.ok && !b.ok, 'only one check at a time');
  let t = 0; const ms2 = createMailSetup({ smtp: mkProbe(), apply: () => {}, now: () => t });
  let blocked = false; for (let i = 0; i < 8; i++) { const x = ms2.start('a@gmail.com', 'zzzz'); await sleep(8); if (!x.ok) blocked = true; }
  ok(blocked, 'more than 6 tries in 10 minutes is refused');
}
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
