// Short-lived security state survives a restart. Run: tsx scripts/test_volatile_state.ts   (no network, no server)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createCodeBook, createAccountPinGuard } from '../src/server/customerAuth.ts';
import { createLoginGuard } from '../src/server/loginGuard.ts';
import { createVolatileState, mapPart, timesPart, isRecord } from '../src/server/volatileState.ts';

let pass = 0, fail = 0;
const ok = (c: unknown, name: string, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-')); const file = path.join(dir, 'volatile_state.json');
let T = 5_000_000; const now = () => T;

// the same wiring as server.ts, as a function: a "boot" builds fresh parts, loads the file, returns them
const boot = () => {
  const customerCodes = createCodeBook(); const pin = createAccountPinGuard();
  const authFails = new Map<string, { n: number; t: number }>();
  const resets = new Map<string, { email: string; expiresAt: number }>();
  const ownerCodes = new Map<string, { codeHash: string; expiresAt: number; attempts: number }>();
  const codeSends = new Map<string, number[]>();
  const vs = createVolatileState(file, { now });
  vs.register('customerCodes', customerCodes); vs.register('pin', pin);
  vs.register('authFails', mapPart(authFails, (f, n) => n - f.t <= 600_000, (v): v is { n: number; t: number } => isRecord(v) && Number.isFinite(v.n) && Number.isFinite(v.t)));
  vs.register('resets', mapPart(resets, (v, n) => v.expiresAt > n, (v): v is { email: string; expiresAt: number } => isRecord(v) && typeof v.email === 'string' && Number.isFinite(v.expiresAt)));
  vs.register('ownerCodes', mapPart(ownerCodes, (v, n) => v.expiresAt > n, (v): v is any => isRecord(v) && typeof v.codeHash === 'string' && v.codeHash.length === 64 && Number.isFinite(v.expiresAt) && Number.isFinite(v.attempts)));
  vs.register('codeSends', timesPart(codeSends, 3_600_000));
  const loaded = vs.load();
  return { vs, customerCodes, pin, authFails, resets, ownerCodes, codeSends, loaded };
};

console.log('A. customer e-mail codes across a restart');
{
  let a = boot(); ok(a.loaded === 0, 'no file yet: starts clean');
  const c: any = a.customerCodes.issue('reset', 'NP-1', T);
  a.vs.save();
  T += 60_000; // a minute later the shop restarts
  const b = boot();
  ok(b.loaded === 5 || b.loaded === 6, 'parts restored (' + b.loaded + ')');
  ok(b.customerCodes.verify('reset', 'NP-1', c.code, T) === 'ok', 'the code e-mailed before the restart still works');
  ok(b.customerCodes.verify('reset', 'NP-1', c.code, T) === 'expired', '... and only once');
}
{
  // wrong tries cannot be reset by restarting
  fs.rmSync(file, { force: true }); T += 1_000_000;
  let a = boot(); const c: any = a.customerCodes.issue('email', 'NP-2', T);
  for (let i = 0; i < 4; i++) a.customerCodes.verify('email', 'NP-2', '000000', T + i);
  a.vs.save(); T += 1000;
  const b = boot();
  ok(b.customerCodes.verify('email', 'NP-2', '000001', T) === 'locked', 'four wrong tries before the restart: the 5th still locks (a restart does not give a fresh 5)');
  // the 30-second wait and the 5-per-hour limit also survive
  fs.rmSync(file, { force: true }); T += 1_000_000;
  const c1 = boot(); for (let i = 0; i < 5; i++) { c1.customerCodes.issue('reset', 'NP-3', T + i * 31_000); }
  T += 5 * 31_000; c1.vs.save();
  const c2 = boot(); const r: any = c2.customerCodes.issue('reset', 'NP-3', T + 40_000);
  ok(r.ok === false && /Too many codes/.test(r.error), 'the "5 codes an hour" limit survives a restart');
}
{
  // expired codes are not brought back
  fs.rmSync(file, { force: true }); T += 1_000_000;
  const a = boot(); const c: any = a.customerCodes.issue('signup', 'NP-4', T); a.vs.save();
  T += 11 * 60_000;
  const b = boot();
  ok(b.customerCodes.verify('signup', 'NP-4', c.code, T) === 'expired', 'a code older than 10 minutes is not restored');
  b.vs.save(); const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(raw.parts.customerCodes.codes.length === 0, 'and it is gone from the file too');
}

console.log('B. PIN lockout and login-failure counters');
{
  fs.rmSync(file, { force: true }); T += 1_000_000;
  const a = boot(); let wait = 0; for (let i = 0; i < 15; i++) wait = a.pin.fail('NP-9', `dev-${i % 3}`, T + i);
  ok(wait > 0 && a.pin.check('NP-9', 'dev-0', T + 100) > 0, 'setup: 15 distributed wrong PINs across 3 devices lock the account');
  a.authFails.set('1.2.3.4', { n: 10, t: T });
  a.vs.save(); T += 5 * 60_000; // restart 5 minutes later
  const b = boot();
  ok(b.pin.check('NP-9', 'dev-0', T) > 0, 'the PIN lockout is still on after a restart');
  T += 6 * 60_000; // 11 minutes total -> authFails (10m window) expired
  const b2 = boot();
  ok(b2.authFails.size === 0, 'a 10-minute login-failure counter that has run out is not brought back');
  T += 10 * 60_000; // past the 15-minute lock
  ok(b2.pin.check('NP-9', 'dev-0', T) === 0, 'after the lock time it opens again (a restart does not make it permanent)');
}
{
  fs.rmSync(file, { force: true }); T += 1_000_000;
  const a = boot(); a.authFails.set('9.9.9.9', { n: 10, t: T }); a.vs.save(); T += 60_000;
  const b = boot(); ok(b.authFails.get('9.9.9.9')?.n === 10, 'an IP blocked for too many wrong passwords stays blocked after a restart');
}

console.log('B2. the main login lock-out (owner / manager / customer)');
{
  fs.rmSync(file, { force: true }); T += 1_000_000;
  const mk = () => { const g = createLoginGuard(); const vs = createVolatileState(file, { now }); vs.register('loginGuard', g); const n = vs.load(); return { g, vs, n }; };
  const ids = { ip: '5.5.5.5', device: 'devicedevicedevice1', account: 'owner' };
  const a = mk(); let w = 0; for (let i = 0; i < 5; i++) w = a.g.fail('owner', ids, T + i);
  ok(w > 0 && a.g.check('owner', ids, T + 10) > 0, 'setup: 5 wrong owner passwords lock the device');
  const wideIds = (i: number) => ({ ip: '7.7.' + i + '.1', device: 'dev' + String(i).padStart(16, '0'), account: 'manager' });
  for (let i = 0; i < 30; i++) a.g.fail('manager', wideIds(i), T + 20 + i); // 30 failures from anywhere: the whole account is locked for a while
  ok(a.g.check('manager', wideIds(99), T + 100) > 0, 'setup: 30 failures from many places lock the manager account');
  a.vs.save(); T += 20_000; // restart 20 seconds later
  const b = mk();
  ok(b.g.check('owner', ids, T) > 0, 'the owner lock is still on after a restart');
  ok(b.g.check('owner', { ...ids, device: 'someotherdevice123', ip: '6.6.6.6' }, T) === 0, '... and does not spill over to another device and network');
  ok(b.g.check('manager', wideIds(99), T) > 0, 'the whole-account lock for the manager survives a restart too');
  // the lock level keeps growing across restarts (1, 5, 15 minutes ...): a restart is not a way to reset it
  b.vs.save(); T += 2 * 60_000; const c = mk();
  ok(c.g.check('owner', ids, T) === 0, 'after the lock time it opens again');
  let w2 = 0; for (let i = 0; i < 5; i++) w2 = c.g.fail('owner', ids, T + i);
  ok(w2 > 60 && w2 <= 5 * 60, 'the next lock is the 2nd level (5 minutes), not the 1st again (' + w2 + ' s)');
  // a day later nothing old is brought back
  c.vs.save(); T += 2 * 86_400_000; const d = mk();
  ok(d.g.size() === 0, 'entries older than the forget window are not restored');
}

console.log('C. reset tokens and owner codes');
{
  fs.rmSync(file, { force: true }); T += 1_000_000;
  const a = boot(); a.resets.set('h'.repeat(64), { email: 'o@x.com', expiresAt: T + 300_000 }); a.resets.set('old', { email: 'o@x.com', expiresAt: T - 1 });
  a.ownerCodes.set('forgot_password:o@x.com', { codeHash: 'a'.repeat(64), expiresAt: T + 600_000, attempts: 2 });
  a.vs.save(); T += 10_000;
  const b = boot();
  ok(b.resets.has('h'.repeat(64)) && !b.resets.has('old'), 'a live reset token is restored, an expired one is not');
  ok(b.ownerCodes.get('forgot_password:o@x.com')?.attempts === 2, 'an owner code keeps its wrong-try count');
}

console.log('D. the file itself');
{
  fs.rmSync(file, { force: true }); T += 1_000_000;
  const a = boot(); a.customerCodes.issue('reset', 'NP-5', T);
  ok(a.vs.save() === true, 'first save writes');
  ok(a.vs.save() === false, 'a second save with nothing changed writes nothing');
  ok(!fs.readdirSync(dir).some((f) => f.endsWith('.tmp')), 'no temp file is left behind');
  ok((fs.statSync(file).mode & 0o077) === 0, 'the file is readable by the server only');
  const text = fs.readFileSync(file, 'utf8'); const code = (a.customerCodes as any).dump(T).codes[0][1].hash;
  ok(text.includes(code) && !/"code"/.test(text), 'it holds the hash of a code, never the code');
  // damaged / foreign files are ignored, never fatal
  for (const [label, body] of [['garbage', '{{{ not json'], ['empty', ''], ['wrong version', JSON.stringify({ v: 2, parts: {} })], ['no parts', JSON.stringify({ v: 1 })], ['null', 'null']] as const) {
    fs.writeFileSync(file, body); let b: any; let threw = false; try { b = boot(); } catch { threw = true; }
    ok(!threw && b.loaded === 0, 'a ' + label + ' file is ignored: clean start');
  }
  // one damaged part does not stop the others; junk entries inside a part are skipped
  fs.writeFileSync(file, JSON.stringify({ v: 1, parts: {
    customerCodes: 'nonsense', pin: [['NP-7', { n: 1, t: T, level: 0, lockedUntil: T + 5000 }], ['bad', { n: 'x' }], 7, null],
    authFails: [['1.1.1.1', { n: 3, t: T }], ['2.2.2.2', 'junk'], [5, { n: 1, t: T }]], resets: { not: 'an array' } } }));
  const b = boot();
  ok(b.pin.check('NP-7', T) > 0 && b.pin.check('bad', T) === 0, 'a good PIN entry is kept, junk entries are skipped');
  ok(b.authFails.size === 1 && b.authFails.has('1.1.1.1'), 'only the well-formed login-failure entry is kept');
  ok(b.loaded >= 3, 'the damaged parts did not stop the others (' + b.loaded + ')');
  // a file from a different format version is not trusted even if it looks right
  fs.writeFileSync(file, JSON.stringify({ v: 2, parts: { authFails: [['3.3.3.3', { n: 10, t: T }]] } }));
  ok(boot().authFails.size === 0, 'a file with another version number is not used, even when its content looks right');
  // a part whose loader throws does not stop the parts after it
  fs.writeFileSync(file, JSON.stringify({ v: 1, parts: { boom: 1, authFails: [['4.4.4.4', { n: 2, t: T }]] } }));
  { const m = new Map<string, any>(); const vs = createVolatileState(file, { now });
    vs.register('boom', { dump: () => 1, load: () => { throw new Error('broken part'); } });
    vs.register('authFails', mapPart(m, () => true, (v): v is any => isRecord(v)));
    ok(vs.load() === 1 && m.has('4.4.4.4'), 'a part that fails to load does not stop the others'); }
  // unwritable place: the shop keeps working
  const vs = createVolatileState(path.join(file, 'cannot', 'be.json')); vs.register('x', { dump: () => 1, load: () => {} });
  let threw = false; try { vs.save(); } catch { threw = true; }
  ok(!threw, 'a file that cannot be written never crashes the shop');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
