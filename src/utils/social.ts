/** Turns what the owner typed into a safe http(s) link, or '' when empty or not a usable link. */
export function cleanSocial(v?: string): string {
  const t = String(v || '').trim();
  if (!t || /\s/.test(t)) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^https?:\/\//i.test(t)) return '';
  const url = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return '';
    return u.toString();
  } catch { return ''; }
}
