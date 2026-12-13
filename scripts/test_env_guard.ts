// Example text from .env.example must never be used as a real setting; real values must never be touched.
import { applyEnvGuard, envGuardCheck, isExampleValue } from '../src/ops/envGuard.ts';
let f = 0; const ok = (c: boolean, m: string) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) f++; };

const logs: string[] = [];
const env: any = {
  SESSION_SECRET: 'your-64-character-random-hex-session-secret',
  GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
  SMTP_USER: 'your-email@gmail.com',
  SMTP_PASS: 'your-16-character-app-password',
  SMTP_FROM: 'Kathmandu Fashion Shop <your-email@gmail.com>',
  OWNER_PASSWORD: 'your-real-owner-password',
  SERVICE_PASSKEY: 'my_manager_pass_2026',      // a real choice that happens to start with "my_": must be kept
  GROK_API_KEY: 'xai-REALLOOKINGKEY0123456789',  // real: kept
  VAPID_SUBJECT: 'mailto:owner@myshop.com.np',   // real: kept
  OTHER_SETTING: 'your-anything'                 // not a guarded name: never touched
};
const r = applyEnvGuard(env, (m) => logs.push(m));
ok(['SESSION_SECRET', 'GEMINI_API_KEY', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'OWNER_PASSWORD'].every((k) => r.ignored.includes(k) && !(k in env)), 'every example value is removed (treated as not set): ' + r.ignored.join(', '));
ok(env.SERVICE_PASSKEY === 'my_manager_pass_2026', 'a real password that starts with "my_" is kept');
ok(env.GROK_API_KEY === 'xai-REALLOOKINGKEY0123456789' && env.VAPID_SUBJECT === 'mailto:owner@myshop.com.np', 'real keys and addresses are kept');
ok(env.OTHER_SETTING === 'your-anything', 'a setting the guard does not know is never touched');
ok(!r.ignored.includes('SERVICE_PASSKEY') && !r.ignored.includes('GROK_API_KEY'), 'real values are not reported');
ok(logs.length === 1 && /SESSION_SECRET/.test(logs[0]), 'one log line names the settings');
ok(!logs.join(' ').includes('your-64-character') && !logs.join(' ').includes('MY_GEMINI'), 'the log never contains a value');
const c = envGuardCheck();
ok(c.level === 'warn' && /SESSION_SECRET/.test(c.detail) && !/your-64-character|MY_GEMINI|your-real/.test(c.detail), 'the Ops-center line warns and shows names only');

const clean: any = { SESSION_SECRET: 'a'.repeat(64), GEMINI_API_KEY: 'AIzaSyReal0123456789', OWNER_PASSWORD: 'Ramro-Pass-77' };
const r2 = applyEnvGuard(clean);
ok(r2.ignored.length === 0 && clean.SESSION_SECRET.length === 64 && clean.OWNER_PASSWORD === 'Ramro-Pass-77', 'a properly set environment is left exactly as it is');
ok(envGuardCheck().level === 'ok', 'and the Ops-center line is ok');

const r3 = applyEnvGuard({ SESSION_SECRET: 'short-but-real-secret' } as any);
ok(r3.ignored.length === 0 && r3.weak.includes('SESSION_SECRET'), 'a short session secret is kept but flagged (never silently replaced: that would sign everyone out)');
ok(envGuardCheck().level === 'warn' && /shorter than 32/.test(envGuardCheck().detail), 'and the Ops-center line says so');

ok(isExampleValue('GEMINI_API_KEY', '  my_gemini_api_key ') && !isExampleValue('GEMINI_API_KEY', '') && !isExampleValue('GEMINI_API_KEY', undefined), 'comparison ignores capitals and spaces; empty is not "example text"');
applyEnvGuard({} as any);
console.log(f ? 'FAILED' : 'all passed'); process.exit(f ? 1 : 0);
