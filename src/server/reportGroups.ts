// "Common problem finder": groups customer reports that talk about the same problem, so the most common one can be shown first.
// It is plain keyword matching (no outside AI service, nothing leaves the server): reports are compared by the important words they share.
const STOP = new Set('the and for you your with this that have has had was were are not but can could would should please when what why how from into over under just very too also its our out all any get got did does doing been being than then them they their there here more some much many still need want like help hello dear sir madam site shop app website page problem issue'.split(' '));

export const keyWords = (text: string): string[] => {
  const words = String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const out = new Set<string>();
  for (let w of words) {
    if (w.length < 3 || STOP.has(w)) continue;
    // light stemming so "orders / ordered / ordering" count as one word
    w = w.replace(/(ing|ed|es|s)$/u, (m) => (w.length - m.length >= 3 ? '' : m));
    if (w.length >= 3 && !STOP.has(w)) out.add(w);
  }
  return [...out];
};

const similar = (a: string[], b: string[]): boolean => {
  if (!a.length || !b.length) return false;
  const sb = new Set(b);
  const inter = a.filter((w) => sb.has(w)).length;
  if (inter === 0) return false;
  if (Math.min(a.length, b.length) <= 2) return inter === Math.min(a.length, b.length) && inter >= 1 && Math.abs(a.length - b.length) <= 2;
  return inter >= 2 && inter / Math.min(a.length, b.length) >= 0.6;
};

export interface GroupedReport { id: string; text: string; createdAt: string; groupId: string; groupSize: number }

/** Adds groupId / groupSize to every report (same problem = same group). Order of the input is kept. */
export function groupReports<T extends { id: string; text: string; createdAt: string }>(list: T[]): (T & { groupId: string; groupSize: number })[] {
  const kw = list.map((r) => keyWords(r.text));
  const parent = list.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (similar(kw[i], kw[j])) parent[find(j)] = find(i);
  const size = new Map<number, number>();
  list.forEach((_, i) => size.set(find(i), (size.get(find(i)) || 0) + 1));
  return list.map((r, i) => ({ ...r, groupId: 'g_' + list[find(i)].id, groupSize: size.get(find(i)) || 1 }));
}
