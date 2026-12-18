// Owner Hub new-device approval, paper backup codes, customer new-device notice, code e-mail layout.
// Run: npx tsx scripts/test_owner_approval.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOwnerApprovals, createOwnerBackupCodes, maskEmail, normalizeBackupCode, MAX_REQUESTS_PER_HOUR, APPROVAL_TTL_MS } from '../src/server/ownerApproval.ts';
import { registerOwnerApprovalRoutes, approvalEmail } from '../src/server/routes/ownerapproval.ts';
import { createCustomerDevices, customerNewDeviceEmail } from '../src/server/customerDevices.ts';
import { codeEmailBody } from '../src/server/codeMail.ts';
import { deviceKeyOf, describeDevice } from '../src/server/deviceId.ts';
import { sessionLimit } from '../src/server/sessionLimits.ts';

let pass = 0, fail = 0;
const ok = (c: unknown, m: string) => { if (c) { pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-approval-'));
let now = 1_000_000;
const clock = () => now;

// ── approvals ────────────────────────────────────────────────────────────
const A = createOwnerApprovals(path.join(dir, 'a.json'), clock);
const dev = { deviceKey: 'd:phone-aaaaaaaaaaaaaaaa', label: 'Android phone, Chrome', ip: '1.2.3.4' };
let r = A.request(dev)!;
ok(r && r.id && r.pollKey && r.token, 'a request gives an id, a device secret and an e-mail link secret');
ok(A.poll(r.id, r.pollKey, dev.deviceKey) === 'pending', 'before the owner answers it is pending (no access)');
ok(A.view('wrong') === null, 'a wrong link shows nothing');
ok(A.view(r.token)?.label === 'Android phone, Chrome', 'the right link shows the device');
ok(A.poll(r.id, r.pollKey, dev.deviceKey) === 'pending', 'merely viewing the link approves nothing');
ok(A.poll(r.id, 'x'.repeat(48), dev.deviceKey) === 'gone', 'a wrong device secret learns nothing');
ok(A.decide('nope', 'approve') === 'gone', 'a wrong token cannot approve');
ok(A.decide(r.token, 'approve') === 'ok', 'the owner approves');
ok(A.poll(r.id, r.pollKey, 'd:other-device-bbbbbbbbbbbb') === 'gone', 'another device cannot use the approval, even with the secret');
ok(A.poll(r.id, r.pollKey, dev.deviceKey) === 'approved', 'the asking device is approved');
ok(A.poll(r.id, r.pollKey, dev.deviceKey) === 'gone', 'the approval works only once');
ok(A.decide(r.token, 'approve') === 'gone', 'the link cannot be used twice');

r = A.request(dev)!;
ok(A.decide(r.token, 'deny') === 'ok' && A.poll(r.id, r.pollKey, dev.deviceKey) === 'denied', '"No, it was not me" refuses the sign-in');

r = A.request(dev)!;
now += APPROVAL_TTL_MS + 1000;
ok(A.view(r.token) === null && A.decide(r.token, 'approve') === 'gone', 'an old link no longer works');
ok(A.poll(r.id, r.pollKey, dev.deviceKey) === 'expired', 'the waiting device is told it expired');

r = A.request(dev)!;
const first = r.token;
const soon = A.resend(r.id, r.pollKey, dev.deviceKey) as any;
ok(soon.error === 'soon' && soon.waitSeconds > 0, 'asking again at once is refused');
now += 61_000;
const again = A.resend(r.id, r.pollKey, dev.deviceKey) as any;
ok(again.token && again.token !== first, 'after a minute a new link is made');
ok(A.decide(first, 'approve') === 'gone', 'the old link stops working when a new one is sent');
now += 61_000; ok((A.resend(r.id, r.pollKey, dev.deviceKey) as any).token, 'third e-mail allowed');
now += 61_000; ok((A.resend(r.id, r.pollKey, dev.deviceKey) as any).error === 'limit', 'a fourth e-mail is refused');

now += 2 * 3600_000;
const B = createOwnerApprovals(path.join(dir, 'b.json'), clock);
let made = 0;
for (let i = 0; i < MAX_REQUESTS_PER_HOUR + 3; i++) if (B.request({ ...dev, deviceKey: 'd:dev-' + String(i).padStart(16, '0') })) made++;
ok(made === MAX_REQUESTS_PER_HOUR, `no more than ${MAX_REQUESTS_PER_HOUR} requests an hour (inbox cannot be flooded)`);

const saved = fs.readFileSync(path.join(dir, 'a.json'), 'utf8');
const r2 = A.request(dev)!;
ok(!fs.readFileSync(path.join(dir, 'a.json'), 'utf8').includes(r2.token) && !fs.readFileSync(path.join(dir, 'a.json'), 'utf8').includes(r2.pollKey), 'the saved file holds only hashes, never a usable secret');
const A2 = createOwnerApprovals(path.join(dir, 'a.json'), clock);
ok(A2.view(r2.token) !== null, 'a waiting request survives a restart');
void saved;

// ── backup codes ─────────────────────────────────────────────────────────
const C = createOwnerBackupCodes(path.join(dir, 'c.json'), clock);
ok(C.remaining() === 0 && !C.consume('ABCD-EFGH'), 'no codes yet: nothing works');
const codes = C.generate(8);
ok(codes.length === 8 && codes.every((c) => /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c)) && new Set(codes).size === 8, 'eight different, easy-to-read codes');
ok(!fs.readFileSync(path.join(dir, 'c.json'), 'utf8').includes(codes[0].replace('-', '')), 'only hashes are saved');
ok(C.consume(codes[0].toLowerCase().replace('-', ' ')) && C.remaining() === 7, 'a code works typed in lower case, with a space');
ok(!C.consume(codes[0]), 'a code works only once');
ok(!C.consume('AAAA-AAAA') && !C.consume('12'), 'a wrong code is refused');
const codes2 = C.generate(8);
ok(!C.consume(codes[1]) && C.consume(codes2[0]), 'new codes cancel the old ones');
ok(createOwnerBackupCodes(path.join(dir, 'c.json'), clock).remaining() === 7, 'codes survive a restart');
ok(normalizeBackupCode('ab-cd 12') === 'ABCD12', 'codes are normalised');
ok(maskEmail('bibek@gmail.com') === 'b***@gmail.com' && maskEmail('x') === '', 'the e-mail is masked');

// ── routes (fake app) ─────────────────────────────────────────────────────
const routes: Record<string, Function[]> = {};
const app = { get: (p: string, ...h: Function[]) => { routes['GET ' + p] = h; }, post: (p: string, ...h: Function[]) => { routes['POST ' + p] = h; } };
const sent: any[] = [];
const sessionsMade: string[] = [];
const noted: string[] = [];
const shared: any = { settings: { recoveryEmail: 'owner@gmail.com', shopName: 'Test Shop' } };
const R = createOwnerApprovals(path.join(dir, 'r.json'), clock);
const RC = createOwnerBackupCodes(path.join(dir, 'rc.json'), clock);
const deps: any = {
  shared, getCredentials: () => ({ ownerId: 'owner', ownerPasswordHash: 'HASH' }),
  createSession: (_r: string, id: string) => { sessionsMade.push(id); return { token: 'TOKEN-' + sessionsMade.length }; },
  setSessionCookie: () => {}, requireRole: () => (_q: any, _s: any, n: any) => n(),
  deviceInfoOf: (req: any) => ({ ip: req.ip || '9.9.9.9', userAgent: req.ua || 'Mozilla/5.0 (Linux; Android 13) Chrome/120', deviceId: req.deviceId || '' }),
  knownDevices: { note: (_r: string, i: any) => { noted.push(deviceKeyOf(i)); return 'new'; } },
  ownerApprovals: R, ownerBackupCodes: RC, enqueueOwnerMail: (to: string, mail: any, key: string) => sent.push({ to, mail, key }),
  cleanShopName: (s: string) => s || 'Shop', guardIds: () => ({}), loginGuard: { check: () => 0, fail: () => 0, success: () => {} }, lockedReply: (res: any) => res.status(429).json({ ok: false }),
  originOf: () => 'https://shop.example', describeDevice, ownerApprovalEnabled: () => true, bcryptCompare: async (p: string) => p === 'secret',
  resolveIpLocation: async () => 'Kathmandu, Nepal'
};
registerOwnerApprovalRoutes(app, deps);
const mkRes = () => { const r: any = { code: 200, body: undefined as any, headers: {} as any }; r.status = (c: number) => { r.code = c; return r; }; r.json = (b: any) => { r.body = b; return r; }; r.type = () => r; r.send = (b: any) => { r.body = b; return r; }; r.set = (h: any) => { Object.assign(r.headers, h); return r; }; return r; };
const call = async (key: string, req: any) => { const res = mkRes(); const hs = routes[key]; for (const h of hs) { let moved = false; await h(req, res, () => { moved = true; }); if (!moved) break; } return res; };
const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 10));

const phone = { deviceId: 'phone-aaaaaaaaaaaaaaaa', ip: '5.5.5.5' };
const ask = deps.startOwnerApproval({ ...phone });
await flushAsync();
ok(ask.ok && sent.length === 1 && sent[0].to === 'owner@gmail.com', 'the login route can start an approval: one e-mail goes to the owner');
const link: string = sent[0].mail.text.match(/https:\/\/shop\.example\/owner-approve\?t=([a-f0-9]+)/)![0];
const tok = link.split('t=')[1];
ok(sent[0].mail.html.includes('Yes, it is me') && sent[0].mail.html.includes(link) && !/password:/i.test(sent[0].mail.text), 'the e-mail has the "Yes, it is me" button and the link, no password');
ok(!JSON.stringify(ask).includes(tok), 'the device is NOT given the e-mail secret');

let res = await call('GET /owner-approve', { query: { t: 'bad' } });
ok(res.code === 404, 'a wrong link page says it is not valid');
res = await call('GET /owner-approve', { query: { t: tok } });
ok(res.code === 200 && /Yes, it is me/.test(res.body) && /method="post"/.test(res.body), 'the right link shows a confirm page with buttons');
res = await call('POST /api/auth/owner-approval/status', { body: { id: ask.id, pollKey: ask.pollKey }, ...phone });
ok(res.body.status === 'pending' && !res.body.token, 'opening the page signed nobody in');
res = await call('POST /owner-approve', { body: { t: tok, a: 'approve' } });
ok(res.code === 200 && /Approved/.test(res.body), 'tapping "Yes, it is me" approves');
res = await call('POST /api/auth/owner-approval/status', { body: { id: ask.id, pollKey: ask.pollKey }, deviceId: 'thief-cccccccccccccccc', ip: '6.6.6.6' });
ok(res.body.status === 'gone' && sessionsMade.length === 0, 'a different device cannot collect the approval');
res = await call('POST /api/auth/owner-approval/status', { body: { id: ask.id, pollKey: ask.pollKey }, ...phone });
ok(res.body.status === 'approved' && res.body.token === 'TOKEN-1' && sessionsMade.length === 1 && noted.length === 1, 'the asking device is signed in and remembered');
res = await call('POST /api/auth/owner-approval/status', { body: { id: ask.id, pollKey: ask.pollKey }, ...phone });
ok(res.body.status === 'gone' && sessionsMade.length === 1, 'asking again does not sign in twice');

now += 3600_000 * 3;
const ask2 = deps.startOwnerApproval({ ...phone, deviceId: 'phone-dddddddddddddddd' });
await flushAsync();
const tok2 = sent[1].mail.text.match(/t=([a-f0-9]+)/)![1];
res = await call('POST /owner-approve', { body: { t: tok2, a: 'deny' } });
res = await call('POST /api/auth/owner-approval/status', { body: { id: ask2.id, pollKey: ask2.pollKey }, deviceId: 'phone-dddddddddddddddd', ip: '5.5.5.5' });
ok(res.body.status === 'denied' && sessionsMade.length === 1, '"No, it was not me" never signs in');
res = await call('POST /owner-approve', { body: { t: tok2, a: 'approve' } });
ok(res.code === 410, 'a refused request cannot be approved afterwards');
shared.settings.recoveryEmail = '';
ok(deps.startOwnerApproval({ ...phone }).reason === 'no-email', 'with no owner e-mail saved, nobody can be asked');
shared.settings.recoveryEmail = 'owner@gmail.com';

res = await call('POST /api/auth/owner-backup-codes', { body: { password: 'wrong' } });
ok(res.code === 401, 'backup codes need the password');
res = await call('POST /api/auth/owner-backup-codes', { body: { password: 'secret' } });
ok(res.body.ok && res.body.codes.length === 8, 'the right password makes 8 codes');
res = await call('GET /api/auth/owner-backup-codes', {});
ok(res.body.remaining === 8 && res.body.approvalOn === true, 'the owner is told how many are left');

// ── e-mails ──────────────────────────────────────────────────────────────
const cm = customerNewDeviceEmail({ shopName: 'Test Shop', name: 'Sita', info: { ip: '1.1.1.1', userAgent: 'Mozilla/5.0 (iPhone) Safari', deviceId: '' } });
ok(/iPhone/.test(cm.text) && !/PIN is:|PIN:/.test(cm.text) && /never included/.test(cm.text) && !/https?:\/\//.test(cm.text), 'customer notice: device, no PIN, no link that could sign in');
const ce = codeEmailBody({ shop: 'Shop', intro: 'Use this code.', code: '123456', footer: 'Ignore if not you.' });
ok(ce.html.includes('123456') && /press and hold/i.test(ce.html) && ce.text.split('\n').includes('123456') && /Copy/.test(ce.text), 'code e-mail: big code, copy hint, code alone on one line in plain text');
ok(!codeEmailBody({ shop: 'S<b>', intro: '<script>', code: '1', footer: '' }).html.includes('<script>'), 'code e-mail escapes text');
ok(approvalEmail({ shopName: 'S', label: '<x>', ip: '1', when: 0, link: 'https://a/b?t=1', minutes: 15 }).html.includes('&lt;x&gt;'), 'approval e-mail escapes the device name');

const CD = createCustomerDevices(path.join(dir, 'cd.json'), clock);
const p1 = { ip: '1.1.1.1', userAgent: 'Android Chrome', deviceId: 'cust-phone-aaaaaaaaaaaa' }, p2 = { ...p1, deviceId: 'cust-phone-bbbbbbbbbbbb' };
ok(CD.note('c1', p1) === 'first', 'a customer first device is remembered silently');
ok(CD.note('c1', p1) === 'known' && CD.note('c1', p2) === 'new', 'same device known, another device is new');
ok(CD.note('c2', p2) === 'first', 'devices are kept per customer');
ok([1, 2, 3].every(() => CD.mayNotify('c1')) && !CD.mayNotify('c1'), 'at most 3 notices an hour per customer');
now += 3700_000; ok(CD.mayNotify('c1'), 'and the count resets after an hour');
ok(sessionLimit('customer') === 1 && sessionLimit('owner') === 1 && sessionLimit('service') === 20, 'limits: one customer device, one owner device, 20 managers');

console.log(`\n${pass} passed, ${fail} failed`);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
