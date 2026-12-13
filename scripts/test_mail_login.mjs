// Gmail login problems: "login rejected" that never clears, and a saved Gmail that is lost after a restart.
// Run: tsx scripts/test_mail_login.mjs   (no network: the mail provider, the cloud copy and the clock are fakes)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createEmailQueue } from '../src/ops/emailQueue.ts';
import { createRepairHub } from '../src/ops/repair.ts';
import { buildRepairAgents, mailLoginProblem } from '../src/ops/repairAgents.ts';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { createDurable } from '../src/ops/durable/index.ts';

let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const authErr = () => Object.assign(new Error('Invalid login: 535-5.7.8 Username and Password not accepted'), { code: 'EAUTH', responseCode: 535 });

console.log('A. a rejected login is named plainly (which login, masked, what to do)');
{
  const t = (src, user) => mailLoginProblem({ source: src, user });
  ok(/saved in Owner Hub \(n\*\*\*@gmail\.com\)/.test(t('owner_profile', 'n***@gmail.com')) && /NEW App Password/.test(t('owner_profile', 'n***@gmail.com')), 'Owner Hub login rejected: told to make a new App Password there');
  const sec = t('secrets', 'o***@gmail.com');
  ok(/Secrets \(SMTP_USER = o\*\*\*@gmail\.com\)/.test(sec) && /No Gmail connected in Owner Hub is saved/.test(sec) && /SMTP_PASS/.test(sec), 'Secrets login rejected: says so, and that the Owner Hub Gmail is not saved here');
  ok(/No Gmail login is set up/.test(t('none', '')), 'no login at all is said plainly');
  ok(/SMTP_USER \/ SMTP_PASS/.test(mailLoginProblem(null)), 'without information the old generic sentence is used');
}

console.log('B. Email Repair agent: real queue, stale "rejected" mark, login that works now');
{
  const dir = tmp('ml-b-'); const img = path.join(dir, 'img'); fs.mkdirSync(img);
  let goodLogin = false, cfg = 'fp-old', src = 'secrets', user = 'old@gmail.com';
  const t = { sendMail: async () => { if (!goodLogin) throw authErr(); return { rejected: [] }; }, verify: async () => { if (!goodLogin) throw authErr(); } };
  const mk = (d) => createEmailQueue({ dataDir: d, getTransport: () => t, from: () => 'a@g.com', sleep: async () => {}, configFingerprint: () => cfg,
    describeTransport: () => ({ source: src, user, host: 'smtp.gmail.com', port: 587, passLen: 16, passFp: 'x', configFp: cfg, isConfigured: true }) });
  const q = mk(dir);
  await q.sendInline({ kind: 'code', key: 'a', to: 'x@y.com', subject: 's', text: 't' });
  q.enqueue({ kind: 'backup', key: 'b', to: 'x@y.com', subject: 's', text: 't', maxAttempts: 1 }); await q.tick();
  ok(q.status().provider.state === 'auth_failed' && q.status().counts.failed === 1, 'setup: auth_failed and one failed mail');
  let t0 = 1_000_000; const now = () => t0;
  const hubFor = (queue) => createRepairHub({ jobsOk: () => true, now, agents: buildRepairAgents({ dataDir: dir, imgDir: img, getShared: () => ({ customers: [], orders: [], groups: [], settings: {} }), flushData: () => true, email: queue, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => null }) });
  const em = (h) => h.status().agents.find((a) => a.id === 'email');
  const hub = hubFor(q);

  // the login is still really rejected: reported with WHICH login, never "fixed"
  t0 += 100_000; await hub.run('email', true);
  ok(em(hub).state !== 'ok' && em(hub).fixes === 0, 'a really rejected login is not reported as fixed (state=' + em(hub).state + ')');
  const shown = em(hub).note;
  ok(/Secrets/.test(shown) && /o\*\*\*@gmail\.com/.test(shown) && !/old@gmail\.com/.test(shown), 'the owner sees which login is rejected, with the address masked', shown);

  // the owner connects a new Gmail that works (the saved login changes, so the config fingerprint changes)
  goodLogin = true; cfg = 'fp-new'; src = 'owner_profile'; user = 'new@gmail.com';
  t0 += 100_000; await hub.run('email', true);
  ok(em(hub).state === 'ok', 'after a working new Gmail the agent is OK again (state=' + em(hub).state + ' note=' + em(hub).note + ')');
  ok(q.status().provider.state !== 'auth_failed', 'the old "rejected" mark is gone');

  // after a restart the cleared state is still cleared
  const q2 = mk(dir); ok(q2.status().provider.state !== 'auth_failed', 'and stays cleared after a restart');

  // stale mark + login that works but nobody changed the settings (fixed in Secrets, then restarted): the repair verifies and clears it
  const dir3 = tmp('ml-b3-'); goodLogin = false; cfg = 'same'; src = 'secrets'; user = 'o@gmail.com';
  const q3 = mk(dir3); await q3.sendInline({ kind: 'code', key: 'z', to: 'x@y.com', subject: 's', text: 't' });
  ok(q3.status().provider.state === 'auth_failed', 'setup: stale mark');
  goodLogin = true;
  const hub3 = hubFor(q3); t0 += 100_000; await hub3.run('email', true);
  ok(em(hub3).state === 'ok' && q3.status().provider.state !== 'auth_failed', 'a login that works again is verified and the mark cleared by the agent (state=' + em(hub3).state + ')');
}

console.log('C. the saved Gmail is lost after a restart while the owner login came back');
{
  const dir = tmp('ml-c-'); const img = path.join(dir, 'img'); fs.mkdirSync(img);
  const live = { gv: 2, sv: 2, ov: 2, customers: [{ customerNumber: 'C1', phone: '9800000001', name: 'A', createdAt: new Date().toISOString() }], orders: [], groups: [], settings: {} };
  const store = new MemoryDurableStore();
  // the local login: owner/manager are real (not default), a Gmail was connected
  let creds = { ownerId: 'bibek', ownerPasswordHash: 'h', mailUser: 'new@gmail.com', mailAppPassword: 'abcdefghijklmnop', recoveryEmail: 'new@gmail.com' };
  let isDefault = false; let restoredMail = 0, restoredAll = 0;
  const d = await createDurable({ dataDir: dir, imgDir: img, store, getShared: () => live, flushData: () => true, requireOwner: (q, s, nx) => nx(),
    readCredentials: () => (isDefault ? null : { ...creds }), credentialsAreDefault: () => isDefault,
    restoreCredentials: (c) => { restoredAll++; creds = { ...c }; isDefault = false; },
    hasMailLogin: () => !!(creds?.mailUser && creds?.mailAppPassword),
    restoreMailLogin: (c) => { restoredMail++; creds = { ...creds, mailUser: c.mailUser, mailAppPassword: c.mailAppPassword }; } });
  await d.runSync(true);
  const doc = await store.getDoc('meta', 'credentials');
  ok(!!doc && JSON.parse(doc.json).mailUser === 'new@gmail.com', 'the cloud copy holds the connected Gmail');
  let p = await d.sentinelProbe(true);
  ok(!p.problem && !p.mailLoginMissing, 'nothing lost: no alarm');

  // restart: the owner login is read back from another file, but the Gmail is gone
  creds = { ownerId: 'bibek', ownerPasswordHash: 'h' };
  p = await d.sentinelProbe(true);
  ok(p.problem && p.mailLoginMissing && /Gmail/.test(p.note), 'the missing Gmail is noticed (' + p.note + ')');
  const msg = await d.sentinelFix();
  ok(creds.mailUser === 'new@gmail.com' && creds.mailAppPassword === 'abcdefghijklmnop' && restoredMail === 1, 'the Gmail is put back from the cloud copy');
  ok(creds.ownerId === 'bibek' && restoredAll === 0, 'the owner/manager login was not touched');
  ok(/Gmail/.test(msg), 'it says what it did: ' + msg);
  p = await d.sentinelProbe(true);
  ok(!p.problem, 'afterwards all is well');

  // a Gmail connected here is NEVER overwritten by an older cloud one
  creds = { ...creds, mailUser: 'other@gmail.com', mailAppPassword: 'zzzzzzzzzzzzzzzz' };
  p = await d.sentinelProbe(true);
  ok(!p.mailLoginMissing, 'a Gmail that exists here is not treated as missing');
  restoredMail = 0; await d.sentinelFix().catch(() => {});
  ok(restoredMail === 0 && creds.mailUser === 'other@gmail.com', 'and never replaced by the cloud one');

  // a shop that never connected a Gmail (uses Secrets): no alarm, no restore
  const store2 = new MemoryDurableStore(); let c2 = { ownerId: 'bibek', ownerPasswordHash: 'h' }; let rm2 = 0;
  const d2 = await createDurable({ dataDir: tmp('ml-c2-'), imgDir: img, store: store2, getShared: () => live, flushData: () => true, requireOwner: (q, s, nx) => nx(),
    readCredentials: () => ({ ...c2 }), credentialsAreDefault: () => false, restoreCredentials: () => {}, hasMailLogin: () => false, restoreMailLogin: () => { rm2++; } });
  await d2.runSync(true);
  p = await d2.sentinelProbe(true);
  ok(!p.problem && rm2 === 0, 'no Gmail was ever connected: nothing to restore, no alarm');

  // the cloud is unreachable: no alarm, nothing restored
  const store3 = new MemoryDurableStore(); let c3 = { ownerId: 'bibek', ownerPasswordHash: 'h', mailUser: 'n@gmail.com', mailAppPassword: 'abcdefghijklmnop' }; let rm3 = 0;
  const d3 = await createDurable({ dataDir: tmp('ml-c3-'), imgDir: img, store: store3, getShared: () => live, flushData: () => true, requireOwner: (q, s, nx) => nx(),
    readCredentials: () => ({ ...c3 }), credentialsAreDefault: () => false, restoreCredentials: () => {}, hasMailLogin: () => !!c3.mailUser, restoreMailLogin: () => { rm3++; } });
  await d3.runSync(true);
  c3 = { ownerId: 'bibek', ownerPasswordHash: 'h' };
  store3.failNext = 50;
  p = await d3.sentinelProbe(true).catch(() => ({ problem: false, mailLoginMissing: false }));
  ok(!p.mailLoginMissing && rm3 === 0, 'cloud unreachable: nothing is restored from a guess');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
