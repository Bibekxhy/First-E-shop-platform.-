// The public contact e-mail must be ONE e-mail address and nothing else.
const STRICT = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/** Returns the address when it is exactly one clean e-mail, otherwise null. */
export const cleanEmail = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return s.length <= 120 && STRICT.test(s) ? s : null;
};

/** Typing filter: an e-mail never has spaces or line breaks, and is never long. */
export const typeEmail = (v: string): string => v.replace(/\s+/g, '').slice(0, 80);

/**
 * Tries to rescue an address that has other text mixed into it. It only returns one of the known good addresses (hints)
 * whose name part the broken value still starts with, so it never invents an address. Returns null when unsure.
 */
export const repairEmail = (broken: unknown, hints: unknown[]): string | null => {
  const b = String(broken ?? '').trim();
  if (!b || cleanEmail(b)) return cleanEmail(b);
  const head = b.split(/\s/)[0].toLowerCase();
  for (const h of hints) {
    const good = cleanEmail(h);
    if (!good) continue;
    const stem = good.slice(0, good.lastIndexOf('.')).toLowerCase(); // everything before the last dot, e.g. name@gmail
    if (head.startsWith(stem)) return good;
  }
  return null;
};

/** Typing filter for phone / WhatsApp numbers: digits, +, -, spaces and brackets only. */
export const typePhone = (v: string): string => v.replace(/[^0-9+\-()\s]/g, '').slice(0, 20);
