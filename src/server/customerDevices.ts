import fs from 'node:fs';
import path from 'node:path';
import { deviceKeyOf, describeDevice, type DeviceInfo } from './deviceId.ts';

/**
 * Customer Hub: remembers which devices each customer has signed in from, so a sign-in from a NEW device can be e-mailed to the customer.
 * A customer's very first device is remembered silently. Only one device stays signed in (see sessionLimits.ts); this is only the notice.
 * At most 3 notices an hour per customer, so nobody can use somebody else's phone number to fill their inbox.
 */
const MAX_DEVICES = 10;
const MAX_NOTICES_PER_HOUR = 3;
type Entry = { key: string; label: string; lastSeen: string };

export function createCustomerDevices(file: string, clock: () => number = Date.now) {
  let db: Record<string, Entry[]> = {};
  const sent: Record<string, number[]> = {};
  try { if (fs.existsSync(file)) { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); if (raw && typeof raw === 'object') db = raw; } } catch { /* starts empty */ }
  const save = () => {
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, file); } catch { /* best effort */ }
  };
  return {
    /** 'first' = nothing known yet (silent), 'known', or 'new' (tell the customer) */
    note(customerNumber: string, info: DeviceInfo): 'first' | 'known' | 'new' {
      const id = String(customerNumber);
      const list = db[id] || (db[id] = []);
      const key = deviceKeyOf(info);
      const hit = list.find((e) => e.key === key);
      const now = new Date(clock()).toISOString();
      if (hit) { hit.lastSeen = now; save(); return 'known'; }
      const wasEmpty = list.length === 0;
      list.push({ key, label: describeDevice(info.userAgent, info.modelHint), lastSeen: now });
      while (list.length > MAX_DEVICES) list.shift();
      save();
      return wasEmpty ? 'first' : 'new';
    },
    /** true = a notice may go out now (and is counted) */
    mayNotify(customerNumber: string): boolean {
      const id = String(customerNumber), t = clock();
      const a = (sent[id] || []).filter((x) => t - x < 3600_000);
      if (a.length >= MAX_NOTICES_PER_HOUR) { sent[id] = a; return false; }
      a.push(t); sent[id] = a; return true;
    }
  };
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** The notice: no PIN, no link that logs anybody in. */
export function customerNewDeviceEmail(o: { shopName: string; name?: string; info: DeviceInfo; when?: Date }): { subject: string; text: string; html: string } {
  const when = (o.when || new Date()).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', dateStyle: 'medium', timeStyle: 'short' });
  const device = describeDevice(o.info.userAgent, o.info.modelHint);
  const location = o.info.location || 'Unknown location';
  const hi = o.name ? `Hi ${o.name},` : 'Hi,';
  const subject = `${o.shopName}: new sign-in to your account`;
  const lines = [
    hi, '',
    `Your ${o.shopName} account was just signed in on a device we have not seen before.`, '',
    `Device: ${device}`,
    `Location: ${location}`,
    `Network (IP): ${o.info.ip}`,
    `When: ${when} (Nepal time)`, '',
    'Only one device can be signed in at a time, so any other phone or browser was signed out.', '',
    'If this was you, you do not need to do anything.',
    'If it was NOT you: sign in again on your own phone and change your password / PIN right away (Profile, then Security).', '',
    'Your password / PIN is never included in an e-mail.'
  ];
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:16px">
<h2 style="margin:0 0 8px;font-size:20px;color:#111827">New sign-in to your account</h2>
<p style="margin:0 0 14px;color:#374151;font-size:15px;line-height:1.5">${esc(hi)} your ${esc(o.shopName)} account was just signed in on a device we have not seen before.</p>
<table style="font-size:14px;color:#374151;margin:0 0 16px;border-collapse:collapse;width:100%">
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">Device</td><td style="padding:4px 0"><b>${esc(device)}</b></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">Location</td><td style="padding:4px 0"><b>${esc(location)}</b></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">Network (IP)</td><td style="padding:4px 0">${esc(o.info.ip)}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">When</td><td style="padding:4px 0">${esc(when)} (Nepal time)</td></tr>
</table>
<p style="margin:0 0 10px;color:#374151;font-size:14px;line-height:1.5">Only one device can be signed in at a time, so any other phone or browser was signed out.</p>
<p style="margin:0;color:#374151;font-size:14px;line-height:1.5">If this was you, do nothing. If it was <b>not</b> you, sign in again on your own phone and change your password / PIN right away (Profile, then Security).</p>
<p style="margin:14px 0 0;color:#9ca3af;font-size:12px">Your password / PIN is never included in an e-mail.</p></div>`;
  return { subject, text: lines.join('\n'), html };
}
