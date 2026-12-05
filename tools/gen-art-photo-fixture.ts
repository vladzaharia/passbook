// Writes the art size test's stand-in for a member photo: 270 px of soft shapes, light falloff and
// sensor grain, so it compresses like a real snapshot (about 120 KB) without being anyone's face.
// Run: node tools/gen-art-photo-fixture.ts
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { encodePng } from '../src/passkit/stamps/png.ts';

const SIZE = 270;
let seed = 0x2545f491;
const rand = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
};

/** Smooth noise: a random lattice every `cell` px, bilinearly blended. */
function field(cell: number): (x: number, y: number) => number {
  const n = Math.ceil(SIZE / cell) + 2;
  const grid = Array.from({ length: n * n }, rand);
  return (x, y) => {
    const gx = x / cell;
    const gy = y / cell;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const fx = gx - x0;
    const fy = gy - y0;
    const g = (i: number, j: number) => grid[j * n + i] as number;
    const top = g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx;
    const bottom = g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx;
    return top * (1 - fy) + bottom * fy;
  };
}

export function artPhotoFixture(): Uint8Array {
  const channels = [0, 1, 2].map(() => [field(90), field(30), field(9)] as const);
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const light = 1 - Math.hypot(x - 110, y - 80) / 420;
      const px = [0, 1, 2].map((c) => {
        const [a, b, d] = channels[c] as (typeof channels)[number];
        const v = (a(x, y) * 0.6 + b(x, y) * 0.3 + d(x, y) * 0.1) * 230 * light;
        return Math.max(0, Math.min(255, Math.round(v + (rand() - 0.5) * 14)));
      });
      data.set([...px, 255], (y * SIZE + x) * 4);
    }
  return encodePng({ width: SIZE, height: SIZE, data });
}

if (import.meta.main) {
  const out = resolve(import.meta.dirname, '../src/passkit/art/__fixtures__/photo-270.png');
  writeFileSync(out, artPhotoFixture());
}
