import type { Rgba } from '../../stamps/png.ts';

/**
 * A 270x270 stand-in for a casual snapshot: a diagonal light gradient under hard-edged blocks and
 * stripes with film grain. It has a real photo's tonal range and clutter but nothing face-like; it
 * exists for determinism and contrast checks. A `bright` frame is the worst case for text contrast.
 */
export function busyPhoto(bright = true): Rgba {
  const size = 270;
  const data = new Uint8Array(size * size * 4);
  let seed = 12345;
  const grain = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 16;
  };
  const blocks = [
    { x: 20, y: 30, w: 90, h: 70, c: [214, 92, 60] },
    { x: 150, y: 10, w: 100, h: 120, c: [60, 120, 190] },
    { x: 60, y: 150, w: 160, h: 100, c: [236, 214, 120] },
  ] as const;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const g = (bright ? 150 : 40) + ((x + y) / (2 * size)) * 100;
      let c = [g, g * 0.98, g * 0.94];
      for (const b of blocks)
        if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) c = [...b.c];
      if (Math.floor((x - y) / 9) % 4 === 0) c = c.map((v) => v * 0.55);
      const n = grain();
      data.set(
        [...c.map((v) => Math.min(255, Math.max(0, Math.round(v + n)))), 255],
        (y * size + x) * 4,
      );
    }
  return { width: size, height: size, data };
}
