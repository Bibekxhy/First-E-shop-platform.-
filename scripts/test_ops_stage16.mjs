// Mail identity: shop name in every mail, sender = connected Gmail, old reset e-mail removed everywhere.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { cleanShopName, escapeHtml, bareAddress, formatFrom, codeSubject, backupSubject, backupFileName, renameInSubject } from '../src/ops/mailIdentity.ts';
import { createEmailQueue } from '../src/ops/emailQueue.ts';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };

console.log('A. names');
ok(cleanShopName('  Himalaya\nWear  ') === 'Himalaya Wear', 'one line, trimmed');
ok(cleanShopName('Bad "<x>" \\ Shop') === 'Bad x Shop', 'quotes and brackets removed (cannot break the From line)');
ok(cleanShopName('') === 'Our Shop' && cleanShopName(undefined) === 'Our Shop', 'empty name → neutral fallback, never an old shop name');
ok(cleanShopName('x'.repeat(200)).length === 60, 'long name is cut');
ok(escapeHtml('<b>"A&B"</b>') === '&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;', 'html-safe in the mail body');
console.log('B. sender');
ok(bareAddress('Old Shop <old@x.com>') === 'old@x.com' && bareAddress('a@b.co') === 'a@b.co' && bareAddress('nonsense') === '', 'address read from SMTP_FROM');
ok(formatFrom({ shopName: 'Himalaya Wear', savedUser: 'new@gmail.com', envFrom: 'Old Shop <old@gmail.com>', smtpUser: 'old@gmail.com' }) === '"Himalaya Wear" <new@gmail.com>', 'connected Gmail beats the old SMTP_FROM secret');
ok(formatFrom({ shopName: 'Himalaya Wear', envFrom: 'Old <old@gmail.com>', smtpUser: 'u@gmail.com' }) === '"Himalaya Wear" <old@gmail.com>', 'no connected Gmail: the secret address stays, but with the CURRENT shop name');
ok(formatFrom({ shopName: 'A' }) === undefined, 'no sender at all → undefined');
console.log('C. subjects');
ok(codeSubject('forgot_password', 'Himalaya Wear') === 'Password Reset Code - Himalaya Wear', 'reset code subject');
ok(codeSubject('change_email', 'Himalaya Wear') === 'Email Verification Code - Himalaya Wear', 'verification subject');
ok(!/Kathmandu Fashion Shop/.test(codeSubject('change_owner_credentials', 'Z')) && !/Kathmandu Fashion Shop/.test(codeSubject('change_manager_credentials', 'Z')), 'no old name inside any subject');
ok(backupSubject('Himalaya Wear', '2026-11-12', 3, 0) === 'Himalaya Wear backup 2026-11-12 (3 customers, 0 pending orders)', 'backup subject');
ok(backupFileName('Himalaya Wear!', '2026-11-12') === 'himalaya-wear-backup-2026-11-12.json' && backupFileName('', 'd') === 'shop-backup-d.json', 'backup file name from the shop name');
ok(renameInSubject('Old Name backup 1', 'Old Name', 'New Name') === 'New Name backup 1' && renameInSubject('x', 'a', 'a') === 'x', 'waiting subject renamed');
console.log('D. queue: retarget + rename + sender used');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q16-')); const sent = [];
  let fromNow = '"A" <a@g.com>';
  const t = { sendMail: async (m) => { sent.push(m); return { rejected: [] }; } };
  const q = createEmailQueue({ dataDir: dir, getTransport: () => null, from: () => fromNow });
  q.enqueue({ kind: 'backup', key: 'k1', to: 'old@gmail.com', subject: 'Old Name backup', text: 'x' });
  q.enqueue({ kind: 'backup', key: 'k2', to: 'other@gmail.com', subject: 'Old Name backup', text: 'x' });
  ok(q.retarget('OLD@gmail.com', 'new@gmail.com') === 1, 'one waiting mail moved from the old address to the new one (case-insensitive)');
  ok(q.rewritePendingSubjects((s) => renameInSubject(s, 'Old Name', 'New Name')) === 2, 'both waiting subjects renamed');
  const q2 = createEmailQueue({ dataDir: dir, getTransport: () => t, from: () => fromNow });
  fromNow = '"New Name" <new@gmail.com>';
  await q2.tick();
  const toNew = sent.find((m) => m.to === 'new@gmail.com');
  ok(!!toNew && toNew.from === '"New Name" <new@gmail.com>' && toNew.subject === 'New Name backup', 'delivered to the new address, from the new sender, with the new name');
  ok(!sent.some((m) => m.to === 'old@gmail.com'), 'nothing is ever sent to the old address');
  ok(!fs.readFileSync(path.join(dir, 'ops', 'email-queue.json'), 'utf8').includes('old@gmail.com'), 'old address no longer in the saved queue');
  // a bounced mark on the old address is forgotten too
  const q3 = createEmailQueue({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'q16b-')), getTransport: () => ({ sendMail: async () => { const e = new Error('no'); e.responseCode = 550; throw e; } }), from: () => 'a@g.com' });
  q3.enqueue({ kind: 'x', key: 'b', to: 'gone@gmail.com', subject: 's', text: 't' }); await q3.tick();
  ok(q3.status().bouncedAddresses.length === 1, 'bounce recorded for the dead address');
  q3.retarget('gone@gmail.com', 'fresh@gmail.com');
  ok(q3.status().bouncedAddresses.length === 0, 'retarget clears the old address bounce mark');
}
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
