/**
 * The look of every e-mail that carries a code (sign-up, recovery, owner password reset ...).
 * An e-mail cannot run a "Copy" button (mail apps do not run scripts), so the code is shown big, spaced, in plain monospace
 * and set to select in one tap; the e-mail says how to copy it. The plain-text version repeats it on a line of its own.
 */
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export function codeEmailBody(o: { shop: string; heading?: string; intro: string; code: string; minutes?: number; footer: string }): { text: string; html: string } {
  const minutes = o.minutes ?? 10;
  const code = String(o.code);
  const spaced = code.split('').join(' ');
  const text = [
    o.heading || o.shop, '',
    o.intro, '',
    'YOUR CODE (press and hold it, then tap Copy):',
    code, '',
    `This code expires in ${minutes} minutes. Never share it with anyone, not even the shop.`,
    o.footer
  ].join('\n');
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px">
<h2 style="margin:0 0 10px;color:#0f172a;font-size:20px">${esc(o.heading || o.shop)}</h2>
<p style="margin:0 0 14px;color:#475569;font-size:15px;line-height:1.5">${esc(o.intro)}</p>
<div style="margin:18px 0 8px;padding:18px 10px;background:#ecfdf5;border:2px dashed #34d399;border-radius:14px;text-align:center">
<div style="font-size:12px;color:#047857;margin-bottom:6px">YOUR CODE</div>
<div aria-label="${esc(spaced)}" style="font-family:'Courier New',Courier,monospace;font-size:34px;font-weight:800;letter-spacing:7px;color:#047857;-webkit-user-select:all;user-select:all">${esc(code)}</div></div>
<p style="margin:0 0 14px;color:#047857;font-size:13px;text-align:center;font-weight:600">To copy: press and hold the code, then tap Copy.</p>
<p style="margin:0 0 6px;color:#64748b;font-size:13px;line-height:1.5">This code expires in ${minutes} minutes. Never share it with anyone, not even the shop.</p>
<p style="margin:0;color:#94a3b8;font-size:12px;line-height:1.5">${esc(o.footer)}</p></div>`;
  return { text, html };
}
