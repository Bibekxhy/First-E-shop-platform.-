import { ensureUniqueTokens, newToken, tokensInUse, TOKEN_RE } from '../src/server/orderTokens.ts';
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const used = new Set(['123456K']);
let r = ensureUniqueTokens([{ token: '123456K' }, { token: '654321M' }, { token: 'bad' }, {}], '123456K', used);
ok(r.items[0].token !== '123456K', 'a token already used by another order is replaced');
ok(r.items[1].token === '654321M', 'a free, well-formed token is kept');
ok(r.items.every((i) => TOKEN_RE.test(i.token)) && new Set(r.items.map((i) => i.token)).size === 4, 'bad/missing tokens get new ones; all 4 lines differ');
ok(r.orderToken === r.items[0].token, 'order token follows the first line');
const u2 = new Set(); let dup = 0; for (let i = 0; i < 5000; i++) { const t = newToken(u2); if (u2.has(t)) dup++; u2.add(t); }
ok(dup === 0 && u2.size === 5000 && [...u2].every((t) => TOKEN_RE.test(t)), '5000 generated tokens: no duplicates, right format');
const full = new Set(); const stub = () => 0; // worst case random: always the same guess
const a = newToken(full, stub); full.add(a); const b = newToken(full, stub);
ok(a !== b, 'even if the random number repeats, the next token is still free');
ok(tokensInUse([{ orderToken: 'a', items: [{ token: 'b' }] }]).size === 2, 'tokensInUse reads order and item tokens');
process.exit(bad ? 1 : 0);
