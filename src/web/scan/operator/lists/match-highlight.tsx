const MASK = '•';

/** One code point folded to its base letter, lower case: `Á` and `a` are the same. */
const fold = (ch: string): string =>
  ch === MASK ? '\u0000' : ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Where the query first matches `text`, as [start, end) in UTF-16 units. Case and accents are
 * ignored. A masked character never matches, so a mask is never revealed or crossed.
 */
export function matchRange(text: string, query: string): [number, number] | null {
  const needle = Array.from(query.trim()).map((ch) => (ch === MASK ? '\u0001' : fold(ch)));
  if (!needle.length) return null;
  const chars = Array.from(text);
  const folded = chars.map(fold);
  const offsets: number[] = [];
  let at = 0;
  for (const ch of chars) {
    offsets.push(at);
    at += ch.length;
  }
  offsets.push(at);
  const want = needle.join('');
  for (let i = 0; i < chars.length; i += 1) {
    let j = i;
    let got = '';
    while (j < chars.length && got.length < want.length) got += folded[j++];
    if (got === want) return [offsets[i] ?? 0, offsets[j] ?? at];
  }
  return null;
}

/** The text with the first run that matches the query in bold. */
export function Matched({ text, query }: { text: string; query: string }) {
  const range = matchRange(text, query);
  if (!range) return <>{text}</>;
  return (
    <>
      {text.slice(0, range[0])}
      <mark className="op-match">{text.slice(range[0], range[1])}</mark>
      {text.slice(range[1])}
    </>
  );
}
