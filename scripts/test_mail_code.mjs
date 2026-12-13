// Replace-Gmail workflow: email + App Password -> send code -> type code -> confirm -> old Gmail replaced
import { createMailSetup } from '../src/ops/mailSetup.ts';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GOOD = 'abcdefghijklmnop';
const mk = (o = {}) => {
  const sent = [];
  const probe = { lookup: async () => ['1.1.1.1'], tcp: async () => {}, verify: async () => {}, send: async (u, p, port, to, subj, text) => { sent.push({ to, subj, text }); }, ...o };
  return { probe, sent };
};
async function waitNotRunning(ms, id) { for (let i = 0; i < 200; i++) { const j = ms.get(id); if (j.state !== 'running') return j; await sleep(5); } return ms.get(id); }

console.log('A. sending the code');
{
  const { probe, sent } = mk(); const applied = [];
  const ms = createMailSetup({ smtp: probe, requireCode: true, randomCode: () => '123456', apply: (e, p) => { applied.push([e, p]); } });
  const s = ms.start('New.Shop@gmail.com', 'abcd efgh ijkl mnop');
  const j = await waitNotRunning(ms, s.id);
  ok(j.state === 'awaiting-code', 'after the login test it WAITS for the code (state ' + j.state + ')');
  ok(applied.length === 0, 'nothing is saved yet (old Gmail stays)');
  ok(sent.length === 1 && sent[0].to === 'new.shop@gmail.com' && sent[0].text.includes('123456'), 'the code is e-mailed to the new Gmail');
  ok(!JSON.stringify(j).includes('123456') && !JSON.stringify(j).includes(GOOD), 'neither the code nor the App Password is in the job sent to the browser');
  ok(j.steps.length === 7 && j.steps.slice(0, 5).every((x) => x.ok === true) && j.steps[5].ok === null, 'steps show 5 done, waiting at "Checking the code"');

  console.log('B. confirming');
  let r = await ms.confirm(s.id, '12');
  ok(!r.ok && /6-digit/.test(r.error), 'short code is refused without using a try');
  r = await ms.confirm(s.id, '000000');
  ok(!r.ok && r.attemptsLeft === 4 && applied.length === 0, 'wrong code: 4 tries left, nothing saved');
  r = await ms.confirm(s.id, '12 34 56');
  ok(r.ok && r.email === 'new.shop@gmail.com', 'right code (spaces ignored) is accepted');
  ok(applied.length === 1 && applied[0][0] === 'new.shop@gmail.com' && applied[0][1] === GOOD, 'only now the new Gmail + App Password are saved (replacing the old)');
  ok(ms.get(s.id).state === 'done' && ms.get(s.id).percent === 100, 'job is done at 100%');
  r = await ms.confirm(s.id, '123456');
  ok(!r.ok, 'the same code cannot be used twice');
}

console.log('C. wrong codes and time limits');
{
  const { probe } = mk(); const applied = [];
  let t = 1000;
  const ms = createMailSetup({ smtp: probe, requireCode: true, randomCode: () => '654321', now: () => t, apply: (e, p) => { applied.push([e, p]); } });
  let s = ms.start('a@gmail.com', GOOD); await waitNotRunning(ms, s.id);
  let r; for (let i = 0; i < 5; i++) r = await ms.confirm(s.id, '111111');
  ok(!r.ok && r.final && ms.get(s.id).state === 'failed' && ms.get(s.id).diagnosis.code === 'too-many-wrong-codes', '5 wrong codes cancel it');
  r = await ms.confirm(s.id, '654321');
  ok(!r.ok && applied.length === 0, 'even the right code is refused after cancelling');

  t += 11 * 60_000;
  s = ms.start('a@gmail.com', GOOD); await waitNotRunning(ms, s.id);
  t += 10 * 60_000 + 1;
  r = await ms.confirm(s.id, '654321');
  ok(!r.ok && ms.get(s.id).diagnosis?.code === 'code-expired' && applied.length === 0, 'a code older than 10 minutes is refused');
}

console.log('D. failures keep the old Gmail');
{
  const { probe, sent } = mk({ verify: async () => { const e = new Error('535 Username and Password not accepted'); e.code = 'EAUTH'; e.responseCode = 535; throw e; } });
  const applied = [];
  const ms = createMailSetup({ smtp: probe, requireCode: true, apply: (e, p) => { applied.push([e, p]); } });
  const s = ms.start('a@gmail.com', GOOD); const j = await waitNotRunning(ms, s.id);
  ok(j.state === 'failed' && j.diagnosis.code === 'bad-code' && sent.length === 0 && applied.length === 0, 'bad App Password: no code is sent, nothing saved');
  const m2 = mk({ send: async () => { throw new Error('550 5.4.5 Daily sending quota exceeded'); } });
  const ms2 = createMailSetup({ smtp: m2.probe, requireCode: true, apply: () => applied.push(1) });
  const s2 = ms2.start('a@gmail.com', GOOD); const j2 = await waitNotRunning(ms2, s2.id);
  ok(j2.state === 'failed' && j2.diagnosis.code === 'send-limit' && applied.length === 0, 'code e-mail cannot be sent: failed, nothing saved');
  const m3 = mk(); 
  const ms3 = createMailSetup({ smtp: m3.probe, requireCode: true, randomCode: () => '222222', apply: () => { throw new Error('disk full'); } });
  const s3 = ms3.start('a@gmail.com', GOOD); await waitNotRunning(ms3, s3.id);
  const r3 = await ms3.confirm(s3.id, '222222');
  ok(!r3.ok && ms3.get(s3.id).state === 'failed', 'right code but saving fails: reported as failure, not success');
  const m4 = mk(); const ms4 = createMailSetup({ smtp: m4.probe, requireCode: true, randomCode: () => '333333', apply: () => {} });
  const a = ms4.start('a@gmail.com', GOOD); await waitNotRunning(ms4, a.id);
  const b = ms4.start('b@gmail.com', GOOD); await waitNotRunning(ms4, b.id);
  ok(ms4.get(a.id) === null && (await ms4.confirm(a.id, '333333')).ok === false, 'sending a new code cancels the older waiting one');
}

console.log('E. old behaviour unchanged when requireCode is off');
{
  const { probe } = mk(); const applied = [];
  const ms = createMailSetup({ smtp: probe, apply: (e, p) => { applied.push([e, p]); } });
  const s = ms.start('a@gmail.com', GOOD); const j = await waitNotRunning(ms, s.id);
  ok(j.state === 'done' && applied.length === 1 && j.steps.length === 6, 'saves straight after the test message');
}
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
