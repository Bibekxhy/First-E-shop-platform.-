// Run: tsx scripts/test_push_key.ts
import { sameApplicationServerKey } from '../src/utils/orderNotifications.ts';
let failed = 0; const ok = (n: string, c: unknown) => { console.log(c ? '[PASS]' : '[FAIL]', n); if (!c) failed++; };
const k1 = new Uint8Array([4, 1, 2, 3, 9]); const k2 = new Uint8Array([4, 1, 2, 3, 8]);
ok('same key is recognised (ArrayBuffer from the browser)', sameApplicationServerKey(k1.buffer.slice(0), k1));
ok('a different key (server data was wiped) is detected', !sameApplicationServerKey(k1.buffer.slice(0), k2));
ok('a different length is detected', !sameApplicationServerKey(new Uint8Array([4, 1]).buffer, k1));
if (failed) { console.log(failed, 'FAILED'); process.exit(1); } console.log('All push-key checks passed.');
