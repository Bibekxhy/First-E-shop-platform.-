// Run: npx tsx scripts/test_security_headers.ts
import { buildCsp, cspModeFrom, securityHeadersFor, parseCspReports, resolveFrameAncestors } from '../src/server/securityHeaders.ts';
let failed = 0; const ok = (n: string, c: unknown) => { console.log(c ? '[PASS]' : '[FAIL]', n); if (!c) failed++; };

const csp = buildCsp();
const dir = (name: string) => (csp.split('; ').find((d) => d.startsWith(name + ' ')) || '');
ok('scripts: no unsafe-inline and no unsafe-eval', !/'unsafe-inline'|'unsafe-eval'/.test(dir('script-src')));
ok('scripts: only the shop itself, 3D-viewer hosts, and Google Identity/Firebase scripts', dir('script-src') === "script-src 'self' 'wasm-unsafe-eval' https://ajax.googleapis.com https://cdn.jsdelivr.net https://unpkg.com https://esm.sh https://www.gstatic.com https://apis.google.com https://accounts.google.com");
ok('frame-src allows Firebase Auth iframe and Google Accounts', dir('frame-src').includes('proud-brace-k0z9n.firebaseapp.com') && dir('frame-src').includes('https://accounts.google.com'));
ok('connect-src allows Firebase Auth and Firestore APIs', dir('connect-src').includes('https://identitytoolkit.googleapis.com') && dir('connect-src').includes('https://securetoken.googleapis.com') && dir('connect-src').includes('https://firestore.googleapis.com') && dir('connect-src').includes('proud-brace-k0z9n.firebaseapp.com'));
ok('plugins are off and <base> is locked', dir('object-src') === "object-src 'none'" && dir('base-uri') === "base-uri 'self'");
ok('forms may only go to the shop and eSewa', dir('form-action').includes("'self'") && dir('form-action').includes('esewa.com.np') && !dir('form-action').includes('*'));
ok('Google Fonts allowed (style + font)', dir('style-src').includes('fonts.googleapis.com') && dir('font-src').includes('fonts.gstatic.com'));
ok('product photos from any https address still work', dir('img-src').includes('https:') && dir('img-src').includes('data:') && dir('img-src').includes('blob:'));
ok('frame-ancestors restricts embedding to self + AI Studio preview hosts (or self on custom domains)', dir('frame-ancestors').startsWith("frame-ancestors 'self'") && !/frame-ancestors[^;]*\*/.test(dir('frame-ancestors').replace(/https:\/\/\*\.(aistudio\.google\.com|googleusercontent\.com|ai\.studio)/g, '')));
ok('frame-ancestors locks down to strict self on custom production domains', resolveFrameAncestors({ APP_URL: 'https://shop.example.com' }) === "'self'");
ok('frame-ancestors supports explicit CSP_FRAME_ANCESTORS override', resolveFrameAncestors({ CSP_FRAME_ANCESTORS: "'none'" }) === "'none'");
ok('violations are reported to the shop', csp.endsWith('report-uri /api/csp-report'));
ok('no broad wildcard host in non-frame directives', !/\*/.test(csp.replace(/frame-ancestors [^;]+/, '')));

ok('mode: default enforce, bad value enforce, off / report-only recognised', cspModeFrom(undefined) === 'enforce' && cspModeFrom('nonsense') === 'enforce' && cspModeFrom(' OFF ') === 'off' && cspModeFrom('report-only') === 'report-only');
const prodHttps = securityHeadersFor({ secure: true, mode: 'enforce', production: true });
ok('production + https: CSP, HSTS, Permissions-Policy, nosniff all present', !!prodHttps['Content-Security-Policy'] && prodHttps['Strict-Transport-Security'] === 'max-age=31536000' && !!prodHttps['Permissions-Policy'] && prodHttps['X-Content-Type-Options'] === 'nosniff');
ok('HSTS has no includeSubDomains / preload', !/includeSubDomains|preload/.test(prodHttps['Strict-Transport-Security']));
ok('plain http: no HSTS', !securityHeadersFor({ secure: false, mode: 'enforce', production: true })['Strict-Transport-Security']);
ok('development server: no CSP (it needs inline scripts)', !securityHeadersFor({ secure: true, mode: 'enforce', production: false })['Content-Security-Policy']);
const ro = securityHeadersFor({ secure: true, mode: 'report-only', production: true });
ok('report-only: blocks nothing (report-only header only)', !!ro['Content-Security-Policy-Report-Only'] && !ro['Content-Security-Policy']);
const off = securityHeadersFor({ secure: true, mode: 'off', production: true });
ok('off: no CSP header at all', !off['Content-Security-Policy'] && !off['Content-Security-Policy-Report-Only']);
ok('camera, microphone, location still allowed for the shop itself', /camera=\(self\)/.test(prodHttps['Permissions-Policy']) && /microphone=\(self\)/.test(prodHttps['Permissions-Policy']) && /geolocation=\(self\)/.test(prodHttps['Permissions-Policy']));

ok('report: old format parsed, query string stripped', parseCspReports({ 'csp-report': { 'effective-directive': 'script-src', 'blocked-uri': 'https://evil.example/x.js?token=abc123' } }).join() === 'script-src blocked https://evil.example/x.js');
ok('report: new Reporting API list parsed', parseCspReports([{ type: 'csp-violation', body: { effectiveDirective: 'img-src', blockedURL: 'http://x.test/a.png' } }]).join() === 'img-src blocked http://x.test/a.png');
ok('report: inline violation described', parseCspReports({ 'csp-report': { 'violated-directive': "script-src-elem 'self'", 'blocked-uri': 'inline' } }).join() === 'script-src-elem blocked inline');
ok('report: browser-extension noise dropped', parseCspReports({ 'csp-report': { 'effective-directive': 'script-src', 'blocked-uri': 'chrome-extension://abcdef/x.js' } }).length === 0 && parseCspReports({ 'csp-report': { 'effective-directive': 'script-src', 'blocked-uri': 'moz-extension://abc/x.js' } }).length === 0);
ok('report: junk bodies are ignored without crashing', [null, undefined, 'x', 5, {}, [], [1, 2], { 'csp-report': 7 }].every((b) => Array.isArray(parseCspReports(b))));
ok('report: at most 5 lines per post', parseCspReports(Array.from({ length: 20 }, () => ({ body: { effectiveDirective: 'img-src', blockedURL: 'https://a.b/c' } }))).length === 5);

if (failed) { console.error(`${failed} check(s) FAILED`); process.exit(1); }
console.log('All security-header checks passed.');
