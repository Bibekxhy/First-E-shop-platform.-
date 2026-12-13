// Order tokens (6 digits + 1 letter, like 122345F) must never be shared by two different orders/lines.
// The phone picks one, but a phone only knows its own orders, so the SERVER is the one that guarantees uniqueness.
export const TOKEN_RE = /^[1-9]\d{5}[A-HJ-NP-Z]$/;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export const newToken = (used: Set<string>, rng: () => number = Math.random): string => {
  for (let i = 0; i < 5000; i++) {
    const t = `${Math.floor(100000 + rng() * 900000)}${LETTERS.charAt(Math.floor(rng() * LETTERS.length))}`;
    if (!used.has(t)) return t;
  }
  // practically unreachable (21.6 million combinations): walk them
  for (let n = 100000; n <= 999999; n++) for (const l of LETTERS) if (!used.has(`${n}${l}`)) return `${n}${l}`;
  return `${Date.now()}`.slice(-6) + 'Z';
};

export const tokensInUse = (orders: any[]): Set<string> => {
  const used = new Set<string>();
  for (const o of orders || []) {
    if (o?.orderToken) used.add(String(o.orderToken).toUpperCase());
    for (const it of o?.items || []) if (it?.token) used.add(String(it.token).toUpperCase());
  }
  return used;
};

/** Keeps the phone's tokens when they are well-formed and unused; otherwise gives a fresh unique one. */
export function ensureUniqueTokens<T extends { token?: string }>(items: T[], orderToken: unknown, used: Set<string>, rng: () => number = Math.random): { items: T[]; orderToken: string } {
  const out = items.map((it) => {
    const t = String(it?.token || '').toUpperCase();
    const token = TOKEN_RE.test(t) && !used.has(t) ? t : newToken(used, rng);
    used.add(token);
    return { ...it, token };
  });
  const ot = String(orderToken || '').toUpperCase();
  const first = out[0]?.token || newToken(used, rng);
  // the order token is the first line's token unless the phone sent another unused, well-formed one
  const orderTok = TOKEN_RE.test(ot) && (ot === first || !used.has(ot)) ? ot : first;
  used.add(orderTok);
  return { items: out, orderToken: orderTok };
}
