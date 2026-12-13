// Stage 4 tests. Run: node_modules/.bin/tsx scripts/test_ops_stage4.mjs
// A fake mail server and a fake clock stand in for real SMTP: this proves OUR retry / duplicate / bounce logic, not Gmail.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createEmailQueue, classify, maskEmail } from '../src/ops/emailQueue.ts';
import { recentErrors } from '../src/ops/errorLog.ts';
import { initErrorLog } from '../src/ops/errorLog.ts';

let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };

const mkdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ops4-'));
const smtpErr = (responseCode, code) => Object.assign(new Error(`smtp ${responseCode} for someone@example.com`), { responseCode, code });
const make = (dir, script) => {
  const clock = { t: 1_800_000_000_000 };
  const sent = []; let calls = 0; let configured = true;
  const transport = { async sendMail(m) { calls++; const act = script(calls, m); if (act) throw act; sent.push(m); return { accepted: [m.to], rejected: [] }; } };
  const q = createEmailQueue({ dataDir: dir, getTransport: () => (configured ? transport : null), from: () => 'shop@x.com', now: () => clock.t, sleep: async () => {} });
  return { q, clock, sent, calls: () => calls, setConfigured: (v) => { configured = v; } };
};
const msg = (o = {}) => ({ key: 'k1', kind: 'backup', to: 'owner@example.com', subject: 'S', text: 'hello', attachments: [{ filename: 'b.json', content: '{"a":1}' }], ...o });
initErrorLog(mkdir());

console.log('classification');
ok(classify(smtpErr(550)) === 'permanent' && classify(smtpErr(553)) === 'permanent', '5xx recipient refusal = permanent (bounce)');
ok(classify(smtpErr(535)) === 'auth' && classify(Object.assign(new Error('x'), { code: 'EAUTH' })) === 'auth', 'login refused = auth problem');
ok(classify(smtpErr(421)) === 'transient' && classify(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })) === 'transient', '4xx and network errors = transient');
ok(maskEmail('owner@example.com') === 'o***@example.com', 'addresses are masked');

console.log('queue: success path');
{
  const { q, sent } = make(mkdir(), () => null);
  const r = q.enqueue(msg());
  ok(!r.duplicate && r.status === 'pending', 'enqueue creates a pending job');
  await q.tick();
  ok(sent.length === 1 && sent[0].attachments[0].content === '{"a":1}' && sent[0].text === 'hello', 'mail sent with its text and attachment');
  ok(q.status().recent[0].status === 'sent' && q.status().counts.sent24h === 1, 'status: sent');
}
console.log('idempotency');
{
  const { q, sent } = make(mkdir(), () => null);
  const a = q.enqueue(msg()); const b = q.enqueue(msg());
  ok(b.duplicate && b.id === a.id, 'same key = same job, no new one');
  await q.tick(); await q.tick();
  const c = q.enqueue(msg());
  await q.tick();
  ok(sent.length === 1 && c.duplicate, 'same key after it was sent: still only ONE mail ever');
  ok(!q.enqueue(msg({ key: 'k2' })).duplicate, 'a different key is a new mail');
}
console.log('retry with growing waits');
{
  const { q, clock, sent, calls } = make(mkdir(), (n) => (n <= 3 ? smtpErr(421) : null));
  q.enqueue(msg());
  await q.tick();
  let st = q.status().recent[0];
  ok(st.status === 'pending' && st.attempts === 1, 'first failure: job stays pending');
  const w1 = new Date(st.nextAttemptAt).getTime() - clock.t;
  await q.tick();
  ok(calls() === 1, 'not retried before its time (no hammering)');
  clock.t += w1; await q.tick();
  st = q.status().recent[0]; const w2 = new Date(st.nextAttemptAt).getTime() - clock.t;
  ok(w1 === 60_000 && w2 === 120_000, 'waits grow: 1 min then 2 min', `${w1} ${w2}`);
  clock.t += w2; await q.tick();
  st = q.status().recent[0]; const w3 = new Date(st.nextAttemptAt).getTime() - clock.t;
  ok(w3 === 240_000, 'third wait is 4 min', String(w3));
  clock.t += w3; await q.tick();
  ok(q.status().recent[0].status === 'sent' && sent.length === 1 && calls() === 4, 'delivered on attempt 4, exactly once');
}
console.log('gives up, then manual retry');
{
  const { q, clock, sent } = make(mkdir(), (n) => (n <= 6 ? smtpErr(421) : null));
  q.enqueue(msg());
  for (let i = 0; i < 8; i++) { await q.tick(); clock.t += 2_000_000; }
  ok(q.status().recent[0].status === 'failed' && q.status().recent[0].attempts === 6 && q.status().counts.failed === 1, 'after 6 attempts: marked failed, kept for the owner');
  ok(sent.length === 0, 'nothing sent while failing');
  const id = q.status().recent[0].id;
  ok(q.retry(id) && !q.retry('nope'), 'retry works only on a failed job');
  await q.tick();
  ok(q.status().recent[0].status === 'sent' && sent.length === 1, 'manual retry delivers it');
}
console.log('bounce tracking');
{
  const { q, calls } = make(mkdir(), () => smtpErr(550));
  q.enqueue(msg({ to: 'nobody@example.com' }));
  await q.tick();
  const st = q.status();
  ok(st.recent[0].status === 'bounced' && st.counts.bounced === 1 && st.recent[0].attempts === 1, 'refused address: bounced, no retries');
  ok(st.bouncedAddresses.length === 1 && st.provider.state !== 'down', 'address recorded; provider NOT blamed');
  q.enqueue(msg({ key: 'k9', to: 'nobody@example.com' })); await q.tick();
  ok(calls() === 1, 'a known-bad address is not tried again');
  ok(q.forgetBounce('nobody@example.com'), 'owner can clear a bounce after fixing the address');
  const { q: q2 } = make(mkdir(), () => null);
}
console.log('provider down alert');
{
  const dir = mkdir(); initErrorLog(dir);
  const { q, clock } = make(dir, () => smtpErr(421));
  for (let i = 1; i <= 4; i++) q.enqueue(msg({ key: 'p' + i }));
  await q.tick();
  const p = q.status().provider;
  ok(p.state === 'down' && p.consecutiveFailures >= 3, 'three failures in a row = provider "down"');
  ok(recentErrors().filter((e) => /provider is down/.test(JSON.stringify(e))).length === 1, 'reported ONCE as an error (not once per failure)');
  const { q: q3 } = make(mkdir(), (n) => (n <= 3 ? smtpErr(421) : null));
  for (let i = 1; i <= 5; i++) q3.enqueue(msg({ key: 'r' + i }));
  await q3.tick();
  ok(q3.status().provider.state === 'ok', 'a later success brings the provider back to ok');
}
console.log('login refused');
{
  const { q } = make(mkdir(), () => smtpErr(535, 'EAUTH'));
  q.enqueue(msg()); await q.tick();
  ok(q.status().provider.state === 'auth_failed', 'wrong SMTP password is flagged as auth_failed straight away');
}
console.log('not configured');
{
  const t = make(mkdir(), () => null); t.setConfigured(false);
  t.q.enqueue(msg()); await t.q.tick();
  ok(t.q.status().provider.state === 'not_configured' && t.q.status().recent[0].status === 'pending' && t.q.status().recent[0].attempts === 0, 'no SMTP keys: job waits, no attempts burned, state says so');
  t.setConfigured(true); t.clock.t += 11 * 60_000; await t.q.tick();
  ok(t.q.status().recent[0].status === 'sent' && t.sent.length === 1, 'once keys are added the waiting mail goes out');
}
console.log('restart safety');
{
  const dir = mkdir();
  const a = make(dir, (n) => smtpErr(421));
  a.q.enqueue(msg()); await a.q.tick();
  const b = make(dir, () => null); b.clock.t = a.clock.t + 120_000;
  ok(b.q.status().counts.pending === 1, 'queue survives a restart');
  await b.q.tick();
  ok(b.sent.length === 1 && b.sent[0].attachments[0].content === '{"a":1}', 'after the restart the mail (with attachment) still goes out');
  ok(fs.readdirSync(path.join(dir, 'ops', 'email-files')).length === 0, 'temporary mail files are cleaned up after sending');
}
console.log('inline mail (verification codes)');
{
  const t = make(mkdir(), (n) => (n === 1 ? smtpErr(421) : null));
  const r = await t.q.sendInline(msg({ kind: 'verify-code', key: 'c1', text: 'code 123456' }));
  ok(r.sent && t.sent.length === 1, 'one network hiccup: second try inside the request succeeds');
  const dup = await t.q.sendInline(msg({ kind: 'verify-code', key: 'c1', text: 'code 123456' }));
  ok(!dup.sent && dup.reason === 'duplicate' && t.sent.length === 1, 'same code key is never sent twice');
  const t2 = make(mkdir(), () => smtpErr(421));
  const r2 = await t2.q.sendInline(msg({ kind: 'verify-code', key: 'c2', text: 'code 654321' }));
  ok(!r2.sent && r2.reason === 'failed' && t2.calls() === 2, 'still failing: gives up after 2 tries (person is told it failed)');
  await t2.q.tick();
  ok(t2.calls() === 2 && t2.q.status().counts.pending === 0, 'a failed code is NEVER retried later');
  const all = fs.readdirSync(path.join(t2.q && os.tmpdir()), { withFileTypes: false }).length >= 0;
  const t3 = make(mkdir(), () => null); t3.setConfigured(false);
  ok((await t3.q.sendInline(msg({ key: 'c3' }))).reason === 'not_configured', 'no SMTP keys: reported as not_configured');
  const dir4 = mkdir(); const t4 = make(dir4, () => smtpErr(421));
  await t4.q.sendInline(msg({ kind: 'verify-code', key: 'c4', text: 'SECRET-654321' }));
  const stored = fs.existsSync(path.join(dir4, 'ops', 'email-queue.json')) ? fs.readFileSync(path.join(dir4, 'ops', 'email-queue.json'), 'utf8') : '';
  const files = fs.readdirSync(path.join(dir4, 'ops', 'email-files')).join(',');
  ok(!stored.includes('SECRET-654321') && files === '', 'a verification code is never written to disk');
}
console.log('error text');
{
  const t = make(mkdir(), () => smtpErr(550));
  t.q.enqueue(msg()); await t.q.tick();
  ok(!JSON.stringify(t.q.status()).includes('someone@example.com'), 'e-mail addresses inside error messages are masked');
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
