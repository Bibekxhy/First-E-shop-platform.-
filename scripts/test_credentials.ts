// Run: tsx scripts/test_credentials.ts   (uses a fake "hash" so it needs no extra packages)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createCredentialStore } from '../src/auth/credentialStore.ts';
let failed = 0; const ok = (n: string, c: unknown) => { console.log(c ? '[PASS]' : '[FAIL]', n); if (!c) failed++; };
const hash = (p: string) => 'H(' + p + ')';
const mk = (dir: string, env: Record<string, string> = {}) =>
  createCredentialStore({ dataFile: path.join(dir, 'store.json'), credFile: path.join(dir, 'credentials.json'), hash, env, log: () => {} });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cred-'));

// 1 brand-new shop with nothing set -> NO default password: both logins are off
let d = tmp(); let s = mk(d);
ok('brand-new shop has NO default password (logins off until one is set)', s.source === 'unset' && s.get().ownerPasswordHash === '' && s.get().servicePasskeyHash === '');
ok('...and nothing half-empty is written to disk', !fs.existsSync(path.join(d, 'credentials.json')));
ok('no default phone number either', s.get().recoveryPhone === '');
s.save({ ownerPasswordHash: 'H(First)', servicePasskeyHash: 'H(FirstMgr)' });
// 2 owner changes password, server restarts -> still the new one
s.save({ ownerPasswordHash: 'H(MyRealPass)' });
s = mk(d);
ok('changed owner password survives a restart', s.get().ownerPasswordHash === 'H(MyRealPass)' && s.source === 'file');
ok('manager password untouched by the owner change', s.get().servicePasskeyHash === 'H(FirstMgr)');
// 3 main file deleted/corrupted -> recovered from the .bak copy
fs.writeFileSync(path.join(d, 'credentials.json'), '{ broken');
s = mk(d);
ok('corrupted login file is recovered from its backup copy', s.get().ownerPasswordHash === 'H(MyRealPass)' && s.source === 'backup');
// 4 both files gone but store.json kept the hashes -> recovered from the shop settings
fs.rmSync(path.join(d, 'credentials.json')); fs.rmSync(path.join(d, 'credentials.json.bak'));
fs.writeFileSync(path.join(d, 'store.json'), JSON.stringify({ settings: { ownerId: 'bibek', ownerPasswordHash: 'H(MyRealPass)', serviceId: 'mgr', servicePasskeyHash: 'H(ManagerPass)', recoveryEmail: 'me@gmail.com' } }));
s = mk(d);
ok('login files lost: logins come back from the saved shop settings, NOT defaults', s.source === 'store' && s.get().ownerPasswordHash === 'H(MyRealPass)' && s.get().servicePasskeyHash === 'H(ManagerPass)' && s.get().ownerId === 'bibek' && s.get().recoveryEmail === 'me@gmail.com');
ok('...and are written back to disk again', fs.existsSync(path.join(d, 'credentials.json')) && fs.existsSync(path.join(d, 'credentials.json.bak')));
// 5 whole data folder wiped, Secrets hold the real passwords
d = tmp(); s = mk(d, { OWNER_PASSWORD: 'FromSecrets', SERVICE_PASSKEY: 'MgrSecrets', RECOVERY_EMAIL: 'Me@Gmail.com' });
ok('data wiped: the Secrets passwords are used instead of the defaults', s.source === 'environment' && s.get().ownerPasswordHash === 'H(FromSecrets)' && s.get().recoveryEmail === 'me@gmail.com');
// 6 a saved change always beats the Secrets
s.save({ ownerPasswordHash: 'H(ChangedInApp)' }); s = mk(d, { OWNER_PASSWORD: 'FromSecrets', SERVICE_PASSKEY: 'MgrSecrets' });
ok('a password changed in the app is not overwritten by the Secrets on restart', s.get().ownerPasswordHash === 'H(ChangedInApp)');
// 7 save failure is reported, not hidden, and memory is not changed
d = tmp(); s = mk(d, { OWNER_PASSWORD: 'EnvPass', SERVICE_PASSKEY: 'EnvMgr' }); fs.rmSync(d, { recursive: true }); fs.writeFileSync(d, 'a file where the folder should be');
let threw = false; try { s.save({ ownerPasswordHash: 'H(x)' }); } catch { threw = true; }
ok('a save that cannot be written to disk raises an error (the server then answers "not changed")', threw && s.get().ownerPasswordHash === 'H(EnvPass)');
// 8 only one Secret set -> only that login exists, the other stays off (never a default)
d = tmp(); s = mk(d, { OWNER_PASSWORD: 'OnlyOwner' });
ok('only OWNER_PASSWORD set: owner can log in, manager stays off', s.get().ownerPasswordHash === 'H(OnlyOwner)' && s.get().servicePasskeyHash === '');
// 9 only the owner password was ever set, then changed in the app -> the change must survive a restart
d = tmp(); s = mk(d, { OWNER_PASSWORD: 'OnlyOwner' }); s.save({ ownerPasswordHash: 'H(Changed)' }); s = mk(d, { OWNER_PASSWORD: 'OnlyOwner' });
ok('owner-only setup: a changed password is kept after restart', s.get().ownerPasswordHash === 'H(Changed)' && s.get().servicePasskeyHash === '');
// 10 the saved login holds an OLD password; the owner then adds / changes the Secret -> the Secret takes over once
d = tmp(); s = mk(d); s.save({ ownerPasswordHash: 'H(OldSaved)', servicePasskeyHash: 'H(OldMgr)' });
s = mk(d, { OWNER_PASSWORD: 'NewSecret', SERVICE_PASSKEY: 'NewMgrSecret', OWNER_ID: 'Bibek-7', SERVICE_ID: 'Mgr-9' });
ok('a Secret added after the app already saved old passwords takes over', s.get().ownerPasswordHash === 'H(NewSecret)' && s.get().servicePasskeyHash === 'H(NewMgrSecret)' && s.get().ownerId === 'bibek-7' && s.get().serviceId === 'mgr-9');
s.save({ ownerPasswordHash: 'H(ChangedInApp2)' });
s = mk(d, { OWNER_PASSWORD: 'NewSecret', SERVICE_PASSKEY: 'NewMgrSecret', OWNER_ID: 'Bibek-7', SERVICE_ID: 'Mgr-9' });
ok('after that, a password changed in the app wins again on restart (same Secret)', s.get().ownerPasswordHash === 'H(ChangedInApp2)' && s.get().servicePasskeyHash === 'H(NewMgrSecret)');
s = mk(d, { OWNER_PASSWORD: 'EvenNewerSecret', SERVICE_PASSKEY: 'NewMgrSecret' });
ok('changing the Secret again replaces it once more', s.get().ownerPasswordHash === 'H(EvenNewerSecret)');
ok('only a scrambled fingerprint of the Secret is remembered (not the password)', /^[0-9a-f]{48}$/.test(JSON.parse(fs.readFileSync(path.join(d, 'credentials.json'), 'utf8')).envFp.ownerPassword));
s.save({ mailUser: 'shop@gmail.com', mailAppPassword: 'abcdefghijklmnop' });
const rawCredJson = fs.readFileSync(path.join(d, 'credentials.json'), 'utf8');
ok('mailAppPassword is encrypted at rest on disk (never stored in plaintext) and decrypted in memory', !rawCredJson.includes('abcdefghijklmnop') && rawCredJson.includes('enc:v1:') && s.get().mailAppPassword === 'abcdefghijklmnop' && mk(d).get().mailAppPassword === 'abcdefghijklmnop');
if (failed) { console.log(failed, 'FAILED'); process.exit(1); } console.log('All credential checks passed.');
