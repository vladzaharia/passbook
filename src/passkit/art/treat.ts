// How each photo treatment colours a pixel. Every treatment keeps the holder's face in natural colour
// and makes a busy background recede, so no cutout is needed: only the way it recedes differs.
import { luma, mix, type Rgb, WHITE } from './color.ts';
import type { PhotoLayer } from './schema.ts';

const BLACK: Rgb = [0, 0, 0];

export interface Treatment {
  /** Blur radius of the surroundings, as a share of the photo's short side. */
  blur: number;
  /** Pixel colour from the sharp and blurred photo and the subject weight (1 on the head and shoulders). */
  color: (sharp: Rgb, soft: Rgb, subject: number) => Rgb;
}

const desaturate = (c: Rgb, t: number): Rgb => {
  const l = luma(c) * 255;
  return mix(c, [l, l, l], t);
};

/** A soft film grade: lifted blacks, warm highlights, a touch less saturation. */
const warmGrade = (c: Rgb): Rgb => {
  const [r, g, b] = desaturate(c, 0.12);
  return [16 + r * 0.98, 10 + g * 0.94, 4 + b * 0.8];
};

/** Pulls the surroundings toward the card ground, brighter ones harder: a bright wall must not glow. */
const recede = (c: Rgb, ground: Rgb, t: number): Rgb => mix(c, ground, t + 0.55 * luma(c));

export function treatmentOf(layer: PhotoLayer, ground: Rgb, ink: Rgb): Treatment {
  switch (layer.treatment) {
    case 'tint': {
      // A gradient map through the ink: deep shade, the ink itself, a pale tint.
      const deep = mix(ink, BLACK, 0.72);
      const pale = mix(ink, WHITE, 0.78);
      const wash = (c: Rgb, t: number) => {
        const l = luma(c);
        const m = l < 0.5 ? mix(deep, ink, l / 0.5) : mix(ink, pale, (l - 0.5) / 0.5);
        return mix(c, m, t);
      };
      return {
        blur: 1 / 80,
        color: (sharp, soft, sub) =>
          mix(recede(wash(soft, 0.7), ground, 0.15), wash(sharp, 0.24), sub),
      };
    }
    case 'warm':
      return {
        blur: 1 / 32,
        color: (sharp, soft, sub) =>
          mix(recede(warmGrade(soft), ground, 0.2), warmGrade(sharp), sub),
      };
    default:
      return {
        blur: 1 / 80,
        color: (sharp, soft, sub) => mix(recede(desaturate(soft, 0.5), ground, 0.3), sharp, sub),
      };
  }
}
