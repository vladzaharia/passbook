import type { Rgba } from '../../stamps/png.ts';

type Triple = [number, number, number];

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
/** `to` laid over `from` at coverage `a`. */
const over = (from: Triple, to: Triple, a: number): Triple => [
  from[0] * (1 - a) + to[0] * a,
  from[1] * (1 - a) + to[1] * a,
  from[2] * (1 - a) + to[2] * a,
];
const scale = (c: Triple, k: number): Triple => [c[0] * k, c[1] * k, c[2] * k];

/**
 * A 270x270 photographic-looking head and shoulders, drawn procedurally (shaded ellipsoid head, hair,
 * features, lit backdrop, film grain), so tests and previews see real tonal ranges without a photo file.
 * A `bright` backdrop is the worst case for text contrast.
 */
export function syntheticPortrait(bright = true, skin: Triple = [226, 172, 140]): Rgba {
  const size = 270;
  const data = new Uint8Array(size * size * 4);
  let seed = 12345;
  const grainAt = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 16;
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const back =
        (bright ? 205 : 70) -
        (40 * Math.hypot(x - 90, y - 70)) / size +
        (bright ? 0 : 30) * smooth(0, 270, 270 - y);
      let c: Triple = [back * 0.96, back, back * 1.04];
      const sh = smooth(1, 0, (Math.hypot((x - 135) / 118, (y - 292) / 105) - 1) * 6);
      const shirt = 48 + 30 * smooth(80, 260, x) + (bright ? 0 : 20);
      c = over(c, [shirt * 0.9, shirt, shirt * 1.3], sh);
      const neck =
        smooth(1, 0, (Math.abs(x - 135) - 25) / 3) *
        smooth(150, 168, y) *
        smooth(1, 0, (y - 270) / 3);
      c = over(c, scale(skin, 0.62), neck);
      const hx = (x - 135) / 55;
      const hy = (y - 108) / 70;
      const r2 = hx * hx + hy * hy;
      const head = smooth(1.02, 0.97, Math.sqrt(r2));
      if (head > 0) {
        const nz = Math.sqrt(Math.max(1 - r2, 0));
        const lit = Math.min(Math.max(0.35 + 0.75 * (-0.5 * hx - 0.4 * hy + 0.75 * nz), 0.2), 1.1);
        let face = scale(skin, lit);
        const hair = smooth(
          0,
          1,
          1.15 - Math.hypot((x - 135) / 62, (y - 92) / 62) + (0.5 - 1.4 * smooth(70, 125, y)),
        );
        face = over(face, [38, 36, 40], hair);
        const feat = (cx: number, cy: number, rx: number, ry: number) =>
          smooth(1, 0.4, Math.hypot((x - cx) / rx, (y - cy) / ry));
        const dark = Math.max(
          feat(116, 108, 8, 3.4),
          feat(154, 108, 8, 3.4),
          0.6 * feat(116, 98, 12, 2.6),
          0.6 * feat(154, 98, 12, 2.6),
          0.35 * feat(139, 132, 5, 9),
          0.7 * feat(135, 152, 15, 3),
        );
        face = scale(face, 1 - dark * 0.85);
        c = over(c, face, head);
      }
      const grain = grainAt();
      data.set([c[0] + grain, c[1] + grain, c[2] + grain, 255], (y * size + x) * 4);
    }
  return { width: size, height: size, data };
}
