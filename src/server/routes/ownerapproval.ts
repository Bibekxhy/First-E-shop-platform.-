// Owner Hub: e-mail approval of a new device, and the paper backup codes that replace it when the e-mail cannot be reached.
// See src/server/ownerApproval.ts for the rules. Nothing here signs anybody in except the status route, and that only for
// the very device that asked (it must know its own secret) after the owner tapped "Yes, it is me".
import { APPROVAL_TTL_MS, maskEmail } from '../ownerApproval.ts';
import { deviceKeyOf, resolveIpLocation } from '../deviceId.ts';

export type OwnerApprovalDeps = Record<string, any>;

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const nepalTime = (t: number) => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', dateStyle: 'medium', timeStyle: 'short' });

/** The e-mail: both "Yes, it is me" (approve) and "No, block this sign-in" (deny) buttons directly in the e-mail.
 *  Each button opens the confirmation screen with its chosen action pre-selected (opening via GET never mutates state so mail scanners stay safe). */
export function approvalEmail(o: { shopName: string; label: string; ip: string; location?: string; when: number; link: string; minutes: number }): { subject: string; text: string; html: string } {
  const when = nepalTime(o.when);
  const loc = o.location || 'Looking up location...';
  const joiner = o.link.includes('?') ? '&' : '?';
  const approveLink = `${o.link}${joiner}intent=approve`;
  const denyLink = `${o.link}${joiner}intent=deny`;
  const subject = `${o.shopName}: is this you signing in to the Owner Hub?`;
  const text = [
    'Someone entered your Owner Hub ID and password on a device this shop has not seen before.',
    '',
    `Device: ${o.label}`,
    `Location: ${loc}`,
    `Network (IP): ${o.ip}`,
    `When: ${when} (Nepal time)`,
    '',
    `YES, IT IS ME — Approve this sign-in (works once, for ${o.minutes} minutes):`,
    approveLink,
    '',
    'NO, IT IS NOT ME — Block & refuse this sign-in immediately:',
    denyLink,
    '',
    'If you block a sign-in you did not start, sign in to the Owner Hub on your own phone and change the owner password.',
    'Your password is never included in an e-mail.'
  ].join('\n');
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:16px">
<h2 style="margin:0 0 8px;font-size:20px;color:#111827">Is this you signing in?</h2>
<p style="margin:0 0 16px;color:#374151;font-size:15px;line-height:1.5">Someone entered your <b>Owner Hub</b> ID and password on a device this shop has not seen before.</p>
<table style="font-size:14px;color:#374151;margin:0 0 20px;border-collapse:collapse;width:100%">
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">Device</td><td style="padding:4px 0"><b>${esc(o.label)}</b></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">Location</td><td style="padding:4px 0"><b>${esc(loc)}</b></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">Network (IP)</td><td style="padding:4px 0">${esc(o.ip)}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">When</td><td style="padding:4px 0">${esc(when)} (Nepal time)</td></tr>
</table>
<a href="${esc(approveLink)}" style="display:block;text-align:center;background:#16a34a;color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 18px;border-radius:12px;margin-bottom:10px">Yes, it is me — Approve Sign-In</a>
<a href="${esc(denyLink)}" style="display:block;text-align:center;background:#dc2626;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 18px;border-radius:12px">No, it is not me — Block Sign-In</a>
<p style="margin:16px 0 0;color:#6b7280;font-size:13px;line-height:1.5">These buttons work once, for ${o.minutes} minutes. Tapping <b>No, it is not me</b> immediately cancels and blocks the waiting device.</p>
<p style="margin:12px 0 0;color:#9ca3af;font-size:12px">If the buttons do not open, copy this address into your browser:<br><span style="word-break:break-all">${esc(o.link)}</span></p></div>`;
  return { subject, text, html };
}

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#f3f4f6;margin:0;padding:24px 16px;color:#111827}.card{max-width:440px;margin:24px auto;background:#fff;border-radius:18px;padding:24px;box-shadow:0 4px 24px rgba(0,0,0,.08)}h1{font-size:21px;margin:0 0 10px}p{font-size:15px;line-height:1.5;color:#374151;margin:0 0 14px}.banner{padding:10px 14px;border-radius:10px;font-size:13.5px;font-weight:600;margin-bottom:14px}.banner-yes{background:#dcfce7;color:#166534;border:1px solid #86efac}.banner-no{background:#fee2e2;color:#991b1b;border:1px solid #fca5a5}dl{font-size:14px;margin:0 0 18px}dt{color:#6b7280;float:left;clear:left;width:96px;padding:3px 0}dd{margin:0 0 6px 96px;padding:3px 0}button{display:block;width:100%;font-size:16px;font-weight:700;border:0;border-radius:12px;padding:15px;margin-top:10px;cursor:pointer}.yes{background:#16a34a;color:#fff}.no-primary{background:#dc2626;color:#fff}.no{background:#fee2e2;color:#991b1b}.secondary{background:#f3f4f6;color:#374151;font-weight:600}</style></head><body><div class="card">${body}</div></body></html>`;

export function registerOwnerApprovalRoutes(app: any, deps: OwnerApprovalDeps): void {
  const { shared, getCredentials, createSession, revokeCallerSession, setSessionCookie, requireRole, deviceInfoOf, knownDevices, ownerApprovals, ownerBackupCodes, enqueueOwnerMail, cleanShopName, guardIds, loginGuard, lockedReply, originOf } = deps;
  const lookupIpLocation = typeof deps.resolveIpLocation === 'function' ? deps.resolveIpLocation : resolveIpLocation;

  const ownerEmail = () => String(shared.settings?.recoveryEmail || shared.settings?.email || '').trim();
  const ownerIdNow = () => String(getCredentials().ownerId || shared.settings?.ownerId || 'owner').trim().toLowerCase();

  /** used by the login route: asks the owner by e-mail. Returns what to tell the device. */
  deps.startOwnerApproval = (req: any) => {
    const to = ownerEmail();
    if (!to) return { ok: false as const, reason: 'no-email' as const };
    const info = deviceInfoOf(req);
    const label = deps.describeDevice(info.userAgent, info.modelHint);
    const made = ownerApprovals.request({ deviceKey: deviceKeyOf(info), label, ip: info.ip });
    if (!made) return { ok: false as const, reason: 'too-many' as const };
    const link = `${originOf(req)}/owner-approve?t=${made.token}`;
    const shopName = cleanShopName(shared.settings?.shopName);
    const headersCopy = { ...(req.headers || {}) };
    void (async () => {
      const location = await lookupIpLocation(info.ip, headersCopy).catch(() => 'Location unavailable');
      ownerApprovals.setLocation?.(made.id, location);
      const mail = approvalEmail({
        shopName,
        label,
        ip: info.ip,
        location,
        when: Date.now(),
        link,
        minutes: Math.round(APPROVAL_TTL_MS / 60000)
      });
      enqueueOwnerMail(to, mail, `owner-approval:${made.id}:1`);
    })();
    return { ok: true as const, id: made.id, pollKey: made.pollKey, expiresInSeconds: Math.round(APPROVAL_TTL_MS / 1000), emailHint: maskEmail(to) };
  };

  // ── the confirm page the e-mail opens ────────────────────────────────────────────────
  app.get('/owner-approve', async (req: any, res: any) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    const t = String(req.query?.t || '');
    const intent = req.query?.intent === 'deny' ? 'deny' : req.query?.intent === 'approve' ? 'approve' : '';
    const v = t ? ownerApprovals.view(t) : null;
    if (!v) return res.status(404).type('html').send(page('Link not valid', '<h1>This link is no longer valid</h1><p>It may have been used already or has expired. Go back to the sign-in screen and ask for a new one.</p>'));
    const loc = v.location || (await lookupIpLocation(v.ip, req.headers).catch(() => 'Location unavailable'));
    const intentBanner = intent === 'deny'
      ? '<div class="banner banner-no">You selected: Block this sign-in. Tap the red button below to block it immediately.</div>'
      : intent === 'approve'
        ? '<div class="banner banner-yes">You selected: Approve this sign-in. Tap the green button below to finish signing in.</div>'
        : '';
    const buttonsHtml = intent === 'deny'
      ? `<button class="no-primary" name="a" value="deny" type="submit" autofocus>Confirm: Block This Sign-In</button><button class="secondary" name="a" value="approve" type="submit">Wait — Yes, it is me (Approve)</button>`
      : `<button class="yes" name="a" value="approve" type="submit" autofocus>Yes, it is me — Approve Sign-In</button><button class="no" name="a" value="deny" type="submit">No, it was not me — Block Sign-In</button>`;
    res.type('html').send(page('Confirm sign-in', `<h1>${intent === 'deny' ? 'Block this sign-in?' : 'Is this you signing in?'}</h1>${intentBanner}<p>Someone entered the Owner Hub ID and password on this device:</p>
<dl><dt>Device</dt><dd><b>${esc(v.label)}</b></dd><dt>Location</dt><dd><b>${esc(loc)}</b></dd><dt>Network (IP)</dt><dd>${esc(v.ip)}</dd><dt>When</dt><dd>${esc(nepalTime(v.createdAt))}</dd></dl>
<form method="post" action="/owner-approve"><input type="hidden" name="t" value="${esc(t)}">${buttonsHtml}</form>`));
  });
  app.post('/owner-approve', (req: any, res: any) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    const t = String(req.body?.t || '');
    const answer = req.body?.a === 'approve' ? 'approve' : 'deny';
    const r = t ? ownerApprovals.decide(t, answer) : 'gone';
    if (r !== 'ok') return res.status(410).type('html').send(page('Link not valid', '<h1>This link is no longer valid</h1><p>It may have been used already or has expired.</p>'));
    if (answer === 'approve') return res.type('html').send(page('Approved', '<h1>Approved</h1><p>Go back to the phone or computer that is waiting. It signs in by itself in a few seconds. You can close this page.</p>'));
    res.type('html').send(page('Blocked', '<h1>Sign-In Blocked</h1><p>That sign-in was refused and the waiting device has been blocked from entering. If you did not try to sign in, change your owner password now: sign in to the Owner Hub on your own phone and open your profile.</p>'));
  });

  // ── the waiting device asks "is it approved yet?" (the only place a session is issued) ──────────
  app.post('/api/auth/owner-approval/status', (req: any, res: any) => {
    const id = String(req.body?.id || ''), pollKey = String(req.body?.pollKey || '');
    const info = deviceInfoOf(req);
    const st = ownerApprovals.poll(id, pollKey, deviceKeyOf(info));
    if (st === 'approved') {
      knownDevices.note('owner', info); // from now on this device is a known one: no e-mail needed next time
      const oid = ownerIdNow();
      revokeCallerSession?.(req);
      const session = createSession('owner', oid);
      setSessionCookie(res, session.token);
      return res.json({ ok: true, status: 'approved', token: session.token, role: 'owner', user: { id: oid } });
    }
    return res.json({ ok: true, status: st });
  });

  app.post('/api/auth/owner-approval/resend', async (req: any, res: any) => {
    const id = String(req.body?.id || ''), pollKey = String(req.body?.pollKey || '');
    const info = deviceInfoOf(req);
    const r: any = ownerApprovals.resend(id, pollKey, deviceKeyOf(info));
    if (r.error === 'soon') return res.status(429).json({ ok: false, error: `Please wait ${r.waitSeconds} seconds before asking again.`, waitSeconds: r.waitSeconds });
    if (r.error === 'limit') return res.status(429).json({ ok: false, error: 'The e-mail was already sent 3 times. Use a backup code, or go back and sign in again later.' });
    if (r.error) return res.status(410).json({ ok: false, error: 'This request has expired. Go back and sign in again.' });
    const to = ownerEmail();
    if (!to) return res.status(400).json({ ok: false, error: 'No owner e-mail is set.' });
    const location = r.location || (await lookupIpLocation(info.ip, req.headers).catch(() => 'Location unavailable'));
    ownerApprovals.setLocation?.(id, location);
    const mail = approvalEmail({ shopName: cleanShopName(shared.settings?.shopName), label: r.label, ip: info.ip, location, when: Date.now(), link: `${originOf(req)}/owner-approve?t=${r.token}`, minutes: Math.round(APPROVAL_TTL_MS / 60000) });
    enqueueOwnerMail(to, mail, `owner-approval:${id}:${Date.now()}`);
    res.json({ ok: true, emailHint: maskEmail(to) });
  });

  // ── paper backup codes (owner only; making new ones needs the password again) ───────────────
  app.get('/api/auth/owner-backup-codes', requireRole('owner'), (_req: any, res: any) => {
    res.json({ ok: true, remaining: ownerBackupCodes.remaining(), createdAt: ownerBackupCodes.createdAt() || null, approvalOn: deps.ownerApprovalEnabled() });
  });
  app.post('/api/auth/owner-backup-codes', requireRole('owner'), async (req: any, res: any) => {
    const password = String(req.body?.password || '').trim();
    const gids = guardIds(req, 'owner-backup');
    const wait = loginGuard.check('owner', gids);
    if (wait > 0) return lockedReply(res, wait);
    const hash = getCredentials().ownerPasswordHash || shared.settings?.ownerPasswordHash;
    // (loaded only when needed; a test can pass its own comparer in deps)
    const compare = deps.bcryptCompare || (await import('../bcryptPool.ts')).bcryptCompare;
    if (!password || !hash || !(await compare(password, hash))) {
      const w = loginGuard.fail('owner', gids);
      return w > 0 ? lockedReply(res, w) : res.status(401).json({ ok: false, error: 'Wrong password.' });
    }
    loginGuard.success('owner', gids);
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, codes: ownerBackupCodes.generate(8) });
  });
}
