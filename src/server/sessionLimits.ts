// How many devices one login may be signed in on at the same time. A newer sign-in pushes the oldest one out.
export type LimitedSession = { token: string; role: 'owner' | 'service' | 'customer'; userId: string; customerNumber?: string; createdAt: number };

const num = (v: unknown, d: number) => { const n = Math.floor(Number(v)); return n >= 1 && n <= 1000 ? n : d; };
export const sessionLimit = (role: string, env: Record<string, string | undefined> = {}): number =>
  role === 'service' ? num(env.MANAGER_MAX_DEVICES, 20)   // one manager passkey, up to 20 managers at once
  : role === 'owner' ? num(env.OWNER_MAX_DEVICES, 1)        // one owner signed in at a time: a newly approved sign-in replaces the old one
  : num(env.CUSTOMER_MAX_DEVICES, 1);                       // one phone per customer: a new sign-in signs the other one out

/** The same person: the same customer account, or the same owner / manager login. */
export const sameIdentity = (a: LimitedSession, b: LimitedSession): boolean =>
  a.role === b.role && (a.role === 'customer' ? (a.customerNumber || a.userId) === (b.customerNumber || b.userId) : a.userId === b.userId);

/** Tokens to sign out so that, including `fresh`, at most `limit` sessions of this identity remain (oldest go first). */
export function tokensToEvict(all: LimitedSession[], fresh: LimitedSession, limit: number): string[] {
  const mine = all.filter((s) => sameIdentity(s, fresh) || s.token === fresh.token);
  if (mine.length <= limit) return [];
  return mine
    .filter((s) => s.token !== fresh.token)
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(0, mine.length - limit)
    .map((s) => s.token);
}
