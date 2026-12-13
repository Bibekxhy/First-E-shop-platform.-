import { findProductByCode, generateProductCode, assignProductCodes, isValidProductCode, matchesProductCode, normalizeCodeQuery } from '../src/utils/productCode.ts';
import { productWhatsAppLink } from '../src/utils/whatsapp.ts';
let fail = 0;
const check = (n: string, ok: boolean) => { console.log(`[${ok ? 'PASS' : 'FAIL'}] ${n}`); if (!ok) fail++; };

check('format: 104A / 202A / 8188B valid; 0104A, 12A, 104a, 104AB invalid', ['104A', '202A', '8188B'].every(isValidProductCode) && ['0104A', '12A', '104a', '104AB', '', null].every((c) => !isValidProductCode(c as any)));
const taken = new Set<string>(); let dupes = 0;
for (let i = 0; i < 20000; i++) { const c = generateProductCode(taken); if (taken.has(c)) dupes++; taken.add(c); if (!isValidProductCode(c)) dupes++; }
check('20,000 generated codes are all valid and unique (rolls into 4 digits)', dupes === 0 && taken.size === 20000);

const groups: any[] = [{ id: 'g1', items: [{ id: 'a' }, { id: 'b', code: '104A' }] }, { id: 'g2', items: [{ id: 'c', code: '104A' }, { id: 'd', code: 'bad' }, { id: 'e', code: '8188B' }] }];
const r = assignProductCodes(groups);
const all = r.groups.flatMap((g: any) => g.items);
check('missing, duplicate and invalid codes are fixed; existing good codes untouched', all.every((i: any) => isValidProductCode(i.code)) && new Set(all.map((i: any) => i.code)).size === 5 && all.find((i: any) => i.id === 'b').code === '104A' && all.find((i: any) => i.id === 'e').code === '8188B' && r.changed === 3);
check('first owner of a duplicate keeps it, the later one changes', all.find((i: any) => i.id === 'c').code !== '104A');
const again = assignProductCodes(r.groups);
check('running again changes nothing and returns the same array', again.changed === 0 && again.groups === r.groups);
check('original input is not mutated', groups[0].items[0].code === undefined);

check('search matches exact code only, case/space-insensitive', matchesProductCode('104a', '104A') && matchesProductCode(' 104 A ', '104A') && !matchesProductCode('104', '104A') && !matchesProductCode('10', '104A') && !matchesProductCode('104A', undefined));
check('normalize', normalizeCodeQuery(' 81-88 b ') === '8188B');

(globalThis as any).window = { location: { origin: 'https://shop.example' } };
const link = decodeURIComponent(productWhatsAppLink({ settings: { whatsapp: '9800000099', shopName: 'Shop' }, product: { id: 'p1', name: 'Blue Shirt', code: '104A' } as any, price: 999 }).split('text=')[1]);
check('WhatsApp message contains the code on its own line', /\n[^\n]*104A[^\n]*\n/.test(link) || /(^|\n)104A(\n|$)/.test(link));
check('WhatsApp message has a "Product code" label and the code in monospace', link.includes('Product code') && link.includes('```104A```'));
check('no code -> no code line (old products never break)', !decodeURIComponent(productWhatsAppLink({ settings: {}, product: { id: 'p1', name: 'X' } as any, price: 1 })).includes('Product code'));
const fg: any[] = [{ items: [{ id: 'a', code: '104A', name: 'A' }] }, { items: [{ id: 'b', code: '8188B', name: 'B' }] }];
check('findProductByCode returns exactly that one product', findProductByCode(fg, '8188b')?.id === 'b' && findProductByCode(fg, ' 104 a ')?.id === 'a');
check('findProductByCode: unknown, partial or empty -> nothing', !findProductByCode(fg, '999Z') && !findProductByCode(fg, '104') && !findProductByCode(fg, '') && !findProductByCode(fg, 'shirt'));
console.log(fail ? `${fail} FAILED` : 'All product-code checks passed.');
process.exit(fail ? 1 : 0);
