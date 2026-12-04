/**
 * Anti-aliased nonzero fill of closed polygons into a coverage grid. Each pixel row is sampled at
 * `SUB` scanlines; along a scanline the covered span is measured exactly, so edges are smooth at any size.
 */
const SUB = 5;

export function fillCoverage(
  polys: readonly number[][],
  gx: number,
  gy: number,
  gw: number,
  gh: number,
): Float32Array {
  const out = new Float32Array(gw * gh);
  const edges: { x0: number; y0: number; x1: number; y1: number; dir: number }[] = [];
  for (const p of polys)
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length;
      const [ax, ay, bx, by] = [p[i], p[i + 1], p[j], p[j + 1]] as [number, number, number, number];
      if (ay === by) continue;
      edges.push(
        ay < by
          ? { x0: ax, y0: ay, x1: bx, y1: by, dir: 1 }
          : { x0: bx, y0: by, x1: ax, y1: ay, dir: -1 },
      );
    }
  const hits: { x: number; dir: number }[] = [];
  for (let row = 0; row < gh; row++)
    for (let k = 0; k < SUB; k++) {
      const y = gy + row + (k + 0.5) / SUB;
      hits.length = 0;
      for (const e of edges)
        if (y >= e.y0 && y < e.y1)
          hits.push({ x: e.x0 + ((y - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0), dir: e.dir });
      hits.sort((a, b) => a.x - b.x);
      let wind = 0;
      for (let h = 0; h < hits.length - 1; h++) {
        wind += (hits[h] as { dir: number }).dir;
        if (wind === 0) continue;
        const xa = (hits[h] as { x: number }).x - gx;
        const xb = (hits[h + 1] as { x: number }).x - gx;
        for (let c = Math.max(0, Math.floor(xa)); c <= Math.min(gw - 1, Math.floor(xb)); c++)
          out[row * gw + c] =
            (out[row * gw + c] as number) + (Math.min(xb, c + 1) - Math.max(xa, c)) / SUB;
      }
    }
  return out;
}
