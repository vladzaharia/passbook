/**
 * Page breaks for `n` rows: greedy, then the tail is kept with at least one row, then the last page
 * takes rows from the one before while it stays the lighter of the two.
 */
export function planPages(
  n: number,
  used: (i: number, j: number) => number,
  first: number,
  rest: number,
  tail: number,
): [number, number][] {
  const chunks: [number, number][] = [];
  for (let i = 0; i < n; ) {
    const free = chunks.length ? rest : first;
    let j = i + 1;
    while (j < n && used(i, j + 1) <= free) j++;
    chunks.push([i, j]);
    i = j;
  }
  const freeOf = (k: number) => (k ? rest : first);
  const last = chunks.at(-1);
  if (!last) return chunks;
  if (used(last[0], last[1]) + tail > freeOf(chunks.length - 1) && last[1] - last[0] > 1) {
    chunks.push([last[1] - 1, last[1]]);
    last[1] -= 1;
  }
  const k = chunks.length - 1;
  const end = chunks[k];
  const prev = chunks[k - 1];
  if (!end || !prev) return chunks;
  while (prev[1] - prev[0] > 1) {
    const moved = used(prev[1] - 1, end[1]);
    if (moved + tail > rest || moved > used(prev[0], prev[1] - 1)) break;
    prev[1] -= 1;
    end[0] -= 1;
  }
  return chunks;
}
