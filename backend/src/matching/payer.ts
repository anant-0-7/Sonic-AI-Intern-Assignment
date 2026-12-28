import type { Customer } from '../domain.js';

const ignore = new Set(
  'neft imps rtgs sepa swift upi cr dr pvt ltd private limited llp inc incorporated corp gmbh inv invoice payment paid dues part partial re for ref tds transfer remittance utr credit from by'.split(
    ' ',
  ),
);
const expansions: Record<string, string> = {
  pkg: 'packaging',
  tech: 'technologies',
  hosp: 'hospitality',
  log: 'logistics',
  pckg: 'packaging',
  clinic: 'clinics',
  intl: 'international',
  svcs: 'services',
};
const words = (s: string) =>
  (s.toLowerCase().match(/[a-z]+/g) ?? [])
    .filter((t) => t.length > 1 && !ignore.has(t))
    .map((t) => (Object.hasOwn(expansions, t) ? expansions[t] : t));
const generic = new Set(
  'clinics hospitality services solutions retail packaging media foods technologies logistics analytics'.split(
    ' ',
  ),
);
function grams(tokens: string[]) {
  const counts = new Map<string, number>();
  for (const t of tokens) {
    const s = ' ' + t + ' ';
    for (let n = 3; n <= 5; n++)
      for (let j = 0; j <= s.length - n; j++) {
        const key = s.slice(j, j + n);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
  }
  return counts;
}
function jaccard(a: string[], b: string[]) {
  const right = new Set(b);
  return [...new Set(a)].filter((t) => right.has(t)).length / (new Set([...a, ...b]).size || 1);
}
// One insertion, deletion, substitution or adjacent transposition. Only use with
// independent name evidence, never with a coincidentally equal invoice amount.
function nearToken(a: string, b: string) {
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length)
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && b[i] === a[i + 1] && a.slice(i + 2) === b.slice(i + 2))
  );
}
export function payerIndex(customers: Customer[]) {
  const docs = customers.map((c) => ({ id: c._id, tokens: words(c.name) }));
  const freq = new Map<string, number>();
  for (const d of docs) for (const k of grams(d.tokens).keys()) freq.set(k, (freq.get(k) ?? 0) + 1);
  function vector(tokens: string[]) {
    const map = grams(tokens);
    let norm = 0;
    for (const [g, count] of map) {
      const v = count * (1 + Math.log((docs.length + 1) / ((freq.get(g) ?? 0) + 1)));
      map.set(g, v);
      norm += v * v;
    }
    return { map, norm: Math.sqrt(norm) };
  }
  const vectors = docs.map((d) => ({ ...d, ...vector(d.tokens) }));
  return (text: string) => {
    const tokens = words(text),
      q = vector(tokens);
    return vectors
      .map((d) => {
        let dot = 0;
        for (const [g, count] of d.map) dot += count * (q.map.get(g) ?? 0);
        const cosine = dot / (q.norm * d.norm || 1);
        const brands = d.tokens.filter((t) => !generic.has(t));
        const joined = d.tokens.length > 1 && tokens.includes(d.tokens.join(''));
        const shared = d.tokens.filter((t) => tokens.includes(t));
        // The same brand followed by a different business name is a collision.
        // A brand alone is usable only if there is no competing name in the text.
        const brandPresent = brands.some((t) => tokens.includes(t));
        const exact = brandPresent && (shared.length >= 2 || tokens.every((t) => d.tokens.includes(t)));
        const fuzzy = d.tokens.some(
          (part) =>
            !shared.includes(part) &&
            shared.length > 0 &&
            (brandPresent || !generic.has(part)) &&
            tokens.some(
              (word) =>
                !generic.has(word) &&
                !d.tokens.includes(word) &&
                (nearToken(part, word) ||
                  (generic.has(part) && part.endsWith('s') && nearToken(part.slice(0, -1), word))),
            ),
        );
        const evidence = joined ? 1 : exact ? 0.82 : fuzzy ? 0.75 : 0;
        const score = Math.min(1, Math.max(evidence, cosine * 0.75 + jaccard(d.tokens, tokens) * 0.25));
        return { id: d.id, score, credible: evidence > 0 };
      })
      .sort((a, b) => Number(b.credible) - Number(a.credible) || b.score - a.score);
  };
}
