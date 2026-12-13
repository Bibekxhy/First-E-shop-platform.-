// Forgiving product search: "baggy pant", "baggypant", "Baggy Pants" and "pants baggy" all find the same products.

const compact = (s: string) => String(s ?? '').toLowerCase().replace(/[^a-z0-9ऀ-ॿ]/g, '');
const words = (s: string) =>
  String(s ?? '').toLowerCase().split(/[^a-z0-9ऀ-ॿ]+/).filter(Boolean);
// pants -> pant, shirts -> shirt, dresses -> dress
const singular = (w: string) => {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(ss|sh|ch|x)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
};

// true when the two words differ by at most one letter (typo / missing letter)
const nearlySame = (a: string, b: string) => {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
};

export const matchesSearch = (query: string, ...fields: Array<string | undefined | null>): boolean => {
  const q = String(query ?? '').trim();
  if (!q) return true;
  const hay = fields.filter(Boolean).join(' ');
  const hayCompact = singularCompact(hay);
  const qCompact = compact(q);
  if (!qCompact) return true;

  // 1) spaces/dashes ignored: "baggypant" == "baggy pant"
  if (hayCompact.includes(qCompact) || hayCompact.includes(compact(words(q).map(singular).join('')))) return true;

  // 2) every typed word is found (any order, plural or single, one-letter typo allowed)
  const hayWords = words(hay).map(singular);
  return words(q).map(singular).every((w) =>
    hayCompact.includes(w) || (w.length >= 5 && hayWords.some((h) => nearlySame(w, h)))
  );
};

// compact text of the product where each word is also reduced to its single form (pants -> pant)
function singularCompact(s: string) {
  return compact(s) + '|' + words(s).map(singular).join('');
}
