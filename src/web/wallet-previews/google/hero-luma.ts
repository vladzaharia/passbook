import { useEffect, useState } from 'react';
import { GOOGLE_HERO_LOCKUP, googleHeroLockupBox } from '@/passkit/art/live-code-geometry.ts';

/** The browser pieces this needs, typed here because the project that checks this folder has no DOM lib. */
interface Ctx {
  drawImage(img: unknown, ...a: number[]): void;
  getImageData(x: number, y: number, w: number, h: number): { data: ArrayLike<number> };
}
interface Canvas {
  width: number;
  height: number;
  getContext(kind: '2d'): Ctx | null;
}
interface Img {
  crossOrigin: string;
  naturalWidth: number;
  src: string;
  onload: (() => void) | null;
}
const dom = globalThis as unknown as {
  Image: new () => Img;
  document: { createElement(tag: 'canvas'): Canvas };
};

/** Mean luma under the lockup's box, as the worker samples it; null when the image cannot be read. */
export function useHeroLuma(src: string, on: boolean): number | null {
  const [value, setValue] = useState<number | null>(null);
  useEffect(() => {
    setValue(null);
    if (!on) return;
    const img = new dom.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const box = googleHeroLockupBox();
        const k = img.naturalWidth / GOOGLE_HERO_LOCKUP.cardW;
        const [x, y, w, h] = [box.x * k, box.y * k, Math.max(1, box.w * k), Math.max(1, box.h * k)];
        const c = dom.document.createElement('canvas');
        c.width = Math.ceil(w);
        c.height = Math.ceil(h);
        const g = c.getContext('2d');
        if (!g) return;
        g.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
        const px = g.getImageData(0, 0, c.width, c.height).data;
        let sum = 0;
        for (let i = 0; i < px.length; i += 4)
          sum += (0.299 * (px[i] ?? 0) + 0.587 * (px[i + 1] ?? 0) + 0.114 * (px[i + 2] ?? 0)) / 255;
        setValue(sum / (px.length / 4));
      } catch {
        setValue(null);
      }
    };
    img.src = src;
  }, [src, on]);
  return value;
}
