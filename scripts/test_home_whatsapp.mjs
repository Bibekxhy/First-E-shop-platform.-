// Home page WhatsApp link: plain chat with the shop account, never a ready-made message; product links keep theirs
import { readFileSync } from 'node:fs';
const w = readFileSync('src/utils/whatsapp.ts', 'utf8');
const home = readFileSync('src/components/WelcomeScreen.tsx', 'utf8') + '\n' + readFileSync('src/components/HomepageInfoDrawer.tsx', 'utf8');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
ok(/shopWhatsAppChatLink[\s\S]{0,200}`https:\/\/wa\.me\/\$\{shopWhatsAppNumber\(settings\)\}`;/.test(w), 'chat link is wa.me/<number> with no text');
ok(home.includes('shopWhatsAppChatLink(settings)'), 'home page uses the plain chat link');
ok(!/wa\.me[^\n]*text=/.test(home), 'home page has no ?text=');
ok(/productWhatsAppLink[\s\S]*\?text=/.test(w), 'product link still carries its message');
process.exit(bad ? 1 : 0);
