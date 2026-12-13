// Run: tsx scripts/test_recovery_email.ts
import { pickRecoveryEmail } from '../src/auth/recoveryEmail.ts';
let failed = 0; const ok = (n: string, c: unknown) => { console.log(c ? '[PASS]' : '[FAIL]', n); if (!c) failed++; };
ok('the e-mail in the login file (the owner\'s last change) beats an old copy in the shop settings', pickRecoveryEmail('New@Gmail.com', 'old@gmail.com') === 'new@gmail.com');
ok('no login-file e-mail: the settings copy is used', pickRecoveryEmail('', 'mine@gmail.com') === 'mine@gmail.com');
ok('junk text is never used as the reset e-mail', pickRecoveryEmail('not an email', 'x', 'shop@gmail.com') === 'shop@gmail.com');
ok('nothing valid: empty (no made-up address)', pickRecoveryEmail('', undefined, null) === '');
if (failed) { console.log(failed, 'FAILED'); process.exit(1); } console.log('All recovery-email checks passed.');
