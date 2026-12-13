import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { upsertKnownDeviceInSupabase } from '../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../db/supabaseWriteQueue.ts';

/**
 * Remembers which devices have signed in to the Owner Hub / Manager Hub, so a sign-in from a NEW device can be reported to the owner.
 * The very first device of a hub is remembered silently (there is nothing to compare with yet).
 * A device is its own random id (X-Device-Id); a browser that keeps none is recognised by network address + browser name instead.
 */
export type HubRole = 'owner' | 'manager';
export type { DeviceInfo } from './deviceId.ts';
import type { DeviceInfo } from './deviceId.ts';
interface Known { key: string; firstSeen: string; lastSeen: string; label: string; ip: string }

export { deviceKeyOf, describeDevice, resolveIpLocation } from './deviceId.ts';
import { deviceKeyOf, describeDevice } from './deviceId.ts';

const MAX_PER_ROLE = 50;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export function createKnownDevices(file: string) {
  let db: Record<HubRole, Known[]> = { owner: [], manager: [] };
  try {
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const r of ['owner', 'manager'] as HubRole[]) if (Array.isArray(raw?.[r])) db[r] = raw[r].filter((k: any) => k && typeof k.key === 'string');
    }
  } catch { /* unreadable: starts empty, the next sign-in is remembered as the first device */ }
  const save = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, file);
    } catch { /* best effort */ }
  };
  return {
    hydrate(next: Partial<Record<HubRole, Known[]>>) {
      for (const r of ['owner', 'manager'] as HubRole[]) {
        if (Array.isArray(next?.[r]) && (next[r]!.length > 0 || db[r].length === 0)) {
          db[r] = next[r]!.filter((k: any) => k && typeof k.key === 'string').slice(-MAX_PER_ROLE);
        }
      }
      save();
    },
    /** 'first' = nothing known yet (remembered silently), 'known', or 'new' (tell the owner) */
    note(role: HubRole, info: DeviceInfo, now = new Date()): 'first' | 'known' | 'new' {
      const key = deviceKeyOf(info);
      const list = db[role];
      const hit = list.find((k) => k.key === key);
      if (hit) {
        hit.lastSeen = now.toISOString();
        const snap = { ...hit };
        enqueueSupabaseWrite(`known_device:${role}:${key}`, () => upsertKnownDeviceInSupabase(role, snap), { label: 'upsertKnownDevice' });
        return 'known';
      }
      const entry: Known = { key, firstSeen: now.toISOString(), lastSeen: now.toISOString(), label: describeDevice(info.userAgent, info.modelHint), ip: info.ip };
      const wasEmpty = list.length === 0;
      list.push(entry);
      if (list.length > MAX_PER_ROLE) list.shift();
      save();
      enqueueSupabaseWrite(`known_device:${role}:${key}`, () => upsertKnownDeviceInSupabase(role, { ...entry }), { label: 'upsertKnownDevice' });
      return wasEmpty ? 'first' : 'new';
    },
    /** is this device already known? (does not change anything) */
    has: (role: HubRole, info: DeviceInfo) => db[role].some((k) => k.key === deviceKeyOf(info)),
    count: (role: HubRole) => db[role].length
  };
}

export function newDeviceEmail(o: { shopName: string; role: HubRole; info: DeviceInfo; when?: Date }): { subject: string; text: string; html: string } {
  const hub = o.role === 'owner' ? 'Owner Hub' : 'Manager Hub';
  const when = (o.when || new Date()).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', dateStyle: 'medium', timeStyle: 'short' });
  const device = describeDevice(o.info.userAgent, o.info.modelHint);
  const location = o.info.location || 'Unknown location';
  const secretKind = o.role === 'owner' ? 'owner password' : 'manager passkey';
  return {
    subject: `${o.shopName}: someone signed in to the ${hub} from a new device`,
    text: [
      `A sign-in to the ${hub} just happened from a device this shop has not seen before.`,
      '',
      `Hub: ${hub}`,
      `Device: ${device}`,
      `Location: ${location}`,
      `Network (IP): ${o.info.ip}`,
      `When: ${when} (Nepal time)`,
      '',
      'If this was you or your team, you can ignore this message.',
      `If it was NOT you: sign in to the Owner Hub right now and change the ${secretKind}, then change the same value in your server environment settings.`,
      '',
      'Your password is never included in an e-mail.'
    ].join('\n'),
    html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:16px">
<h2 style="margin:0 0 8px;font-size:20px;color:#111827">New sign-in to the ${esc(hub)}</h2>
<p style="margin:0 0 16px;color:#374151;font-size:15px;line-height:1.5">A sign-in to the <b>${esc(hub)}</b> just happened from a device this shop has not seen before.</p>
<table style="font-size:14px;color:#374151;margin:0 0 18px;border-collapse:collapse;width:100%">
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">Hub</td><td style="padding:4px 0"><b>${esc(hub)}</b></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">Device</td><td style="padding:4px 0"><b>${esc(device)}</b></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">Location</td><td style="padding:4px 0"><b>${esc(location)}</b></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">Network (IP)</td><td style="padding:4px 0">${esc(o.info.ip)}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">When</td><td style="padding:4px 0">${esc(when)} (Nepal time)</td></tr>
</table>
<p style="margin:0 0 10px;color:#374151;font-size:14px;line-height:1.5">If this was you or your team, you can ignore this message.</p>
<p style="margin:0;color:#374151;font-size:14px;line-height:1.5">If it was <b>not</b> you, sign in to the Owner Hub right now and change the <b>${esc(secretKind)}</b>, then update the same value in your server environment settings.</p>
<p style="margin:14px 0 0;color:#9ca3af;font-size:12px">Your password is never included in an e-mail.</p></div>`
  };
}
