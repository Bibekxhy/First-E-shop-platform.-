// Run: tsx scripts/test_login_guard.ts
import { createLoginGuard, cleanDeviceId, waitText, LOCK_MINUTES } from '../src/server/loginGuard.ts';
let failed = 0; const ok = (n: string, c: unknown) => { console.log(c ? '[PASS]' : '[FAIL]', n); if (!c) failed++; };
const g = createLoginGuard(); const T = 1_000_000_000_000;
const A = { ip: '1.1.1.1', device: 'samsung-device-id-0001', account: 'owner' };
for (let i = 0; i < 4; i++) g.fail('owner', A, T + i);
ok('4 wrong tries: still allowed', g.check('owner', A, T + 10) === 0);
const w5 = g.fail('owner', A, T + 20);
ok('5th wrong try starts a 1 minute timer', w5 >= 59 && w5 <= 60 && g.check('owner', A, T + 30) > 0);
ok('timer ends after 1 minute', g.check('owner', A, T + 20 + 61_000) === 0);
for (let i = 0; i < 5; i++) g.fail('owner', A, T + 70_000 + i);
ok('next 5 wrong tries lock for 5 minutes (it grows)', g.check('owner', A, T + 70_100) > 200 && g.check('owner', A, T + 70_100) <= 300);
ok('same device cannot dodge by going back and trying another account name', g.check('owner', { ...A, account: 'someone-else' }, T + 70_100) > 0);
ok('another phone on the SAME ip and SAME account is NOT blocked (no shared-network collateral lockout)', g.check('owner', { ...A, device: 'brand-new-device-id-9999' }, T + 70_100) === 0);
ok('another phone on the SAME ip and ANOTHER account is NOT blocked', g.check('owner', { ip: '1.1.1.1', device: 'other-user-device-0001', account: 'other-user' }, T + 70_100) === 0);
ok('a different phone on a different ip is NOT blocked (no lock-out of the real owner)', g.check('owner', { ip: '9.9.9.9', device: 'owner-phone-device-0002', account: 'owner' }, T + 70_100) === 0);
ok('locks are separate for manager', g.check('manager', A, T + 70_100) === 0);
ok('locks are separate for customers', g.check('customer', A, T + 70_100) === 0);
// Escalating Phone 1 all the way to a 1-hour (60-minute) lockout must NEVER spill onto Phone 2 on the same Wi-Fi
for (let i = 0; i < 5; i++) g.fail('owner', A, T + 400_000 + i); // level 2 -> 15 min
for (let i = 0; i < 5; i++) g.fail('owner', A, T + 1_400_000 + i); // level 3 -> 60 min (1 hour)
ok('Phone 1 reaches 1-hour lockout after repeated failures', g.check('owner', A, T + 1_400_100) > 3000);
ok('Phone 2 on the same shared Wi-Fi IP still has 0 wait time even when Phone 1 is in a 1-hour lockout', g.check('owner', { ip: '1.1.1.1', device: 'innocent-phone-device-02', account: 'owner' }, T + 1_400_100) === 0);
const gNoDev = createLoginGuard();
for (let i = 0; i < 5; i++) gNoDev.fail('customer', { ip: '4.4.4.4', device: '', account: '9800000001' }, T + i);
ok('requests without X-Device-Id lock on the missing-device bucket without blocking real devices on that IP', gNoDev.check('customer', { ip: '4.4.4.4', device: '', account: '9800000002' }, T + 10) > 0 && gNoDev.check('customer', { ip: '4.4.4.4', device: 'real-phone-device-0001', account: '9800000002' }, T + 10) === 0);
const gRot = createLoginGuard();
for (let i = 0; i < 10; i++) gRot.fail('customer', { ip: '6.6.6.6', device: 'script-rot-dev-' + String(i).padStart(8, '0'), account: '9800000001' }, T + i);
ok('script rotating 10+ fake device IDs on one IP within 15m hits brief anti-rotation pause (<= 2m, never 1h)', (() => { const w = gRot.check('customer', { ip: '6.6.6.6', device: 'script-rot-dev-00000099', account: '9800000001' }, T + 20); return w > 0 && w <= 120; })());
const g2 = createLoginGuard();
for (let i = 0; i < 5; i++) g2.fail('customer', { ip: '2.2.2.2', device: 'attacker-device-0000001', account: '9800000000' }, T + i);
ok('phone-number guessing from one device is locked', g2.check('customer', { ip: '3.3.3.3', device: 'attacker-device-0000001', account: '9800000001' }, T + 10) > 0);
const g3 = createLoginGuard();
for (let i = 0; i < 31; i++) g3.fail('owner', { ip: '5.5.5.' + i, device: 'rotating-device-' + String(i).padStart(8, '0'), account: 'owner' }, T + i);
ok('rotating ip AND device still hits the per-account safety net', g3.check('owner', { ip: '8.8.8.8', device: 'fresh-device-000000001', account: 'owner' }, T + 100) > 0);
ok('...but the net is short (15 min), so the owner is never locked out for long', g3.check('owner', { ip: '8.8.8.8', device: 'fresh-device-000000001', account: 'owner' }, T + 100 + 16 * 60_000) === 0);
const g4 = createLoginGuard();
for (let i = 0; i < 4; i++) g4.fail('owner', A, T + i); g4.success('owner', A);
for (let i = 0; i < 4; i++) g4.fail('owner', A, T + 100 + i);
ok('a correct login resets the count', g4.check('owner', A, T + 200) === 0);
ok('device id check accepts a real id and rejects junk', cleanDeviceId('abcd1234-efgh5678') !== '' && cleanDeviceId('x') === '' && cleanDeviceId('<script>alert(1)</script>') === '');
ok('wait text reads well', waitText(45) === '45 seconds' && waitText(61) === '2 minutes' && waitText(3600) === '1 hour' && waitText(7200) === '2 hours');
ok('timer ladder is 1,5,15,60,360,1440 minutes', LOCK_MINUTES.join() === '1,5,15,60,360,1440');
if (failed) { console.log(failed, 'FAILED'); process.exit(1); } console.log('All login-guard checks passed.');
