// Mail identity: every e-mail the shop sends carries the CURRENT shop name (read when the mail is made, never copied into code),
// and the sender is the Gmail the owner connected. Pure helpers, no server state, so they are easy to test.

const FALLBACK = 'Our Shop';

/** The shop name as it is safe to put in a subject line or a "From" name: one line, no quotes/brackets, not too long. */
export const cleanShopName = (raw: unknown, fallback = FALLBACK): string => {
  const s = String(raw ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[<>"\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return s || fallback;
};

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Pulls the bare address out of "Name <a@b.c>" or "a@b.c". Returns '' when there is none. */
export const bareAddress = (v: unknown): string => {
  const s = String(v ?? '').trim();
  const m = s.match(/<([^<>@\s]+@[^<>@\s]+)>/) || s.match(/^([^<>@\s]+@[^<>@\s]+)$/);
  return m ? m[1].trim() : '';
};

/**
 * The "From" of every mail. The address is the connected Gmail when there is one (a saved, checked login always wins over the
 * old SMTP_FROM secret, which is why mail kept showing the old address). The display name is the shop name.
 */
export const formatFrom = (o: { shopName: unknown; savedUser?: string; envFrom?: string; smtpUser?: string }): string | undefined => {
  const address = (o.savedUser || '').trim() || bareAddress(o.envFrom) || (o.smtpUser || '').trim();
  if (!address) return undefined;
  return `"${cleanShopName(o.shopName)}" <${address}>`;
};

export type CodePurpose = 'forgot_password' | 'change_owner_credentials' | 'change_manager_credentials' | string;

export const codeSubject = (purpose: CodePurpose, shopName: unknown): string => {
  const shop = cleanShopName(shopName);
  const what = purpose === 'forgot_password' ? 'Password Reset Code'
    : purpose === 'change_owner_credentials' ? 'Owner Security Verification Code'
    : purpose === 'change_manager_credentials' ? 'Manager Security Verification Code'
    : 'Email Verification Code';
  return `${what} - ${shop}`;
};

export const backupSubject = (shopName: unknown, day: string, customers: number, pendingOrders: number): string =>
  `${cleanShopName(shopName)} backup ${day} (${customers} customers, ${pendingOrders} pending orders)`;

/** A file name made from the shop name: letters and digits only, so every system accepts it. */
export const shopSlug = (shopName: unknown): string => {
  const s = cleanShopName(shopName, 'shop').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  return s || 'shop';
};
export const backupFileName = (shopName: unknown, day: string): string => `${shopSlug(shopName)}-backup-${day}.json`;

/** Replaces the old shop name by the new one inside a waiting mail's subject (whole-name match only). */
export const renameInSubject = (subject: string, oldName: string, newName: string): string => {
  const o = cleanShopName(oldName, ''); const n = cleanShopName(newName, '');
  if (!o || !n || o === n) return subject;
  return subject.split(o).join(n);
};
