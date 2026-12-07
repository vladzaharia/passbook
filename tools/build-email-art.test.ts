import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAN_ICONS, ROW_ICONS } from '../src/generated/plan-icons.ts';
import {
  BUDDY_SLICES,
  BUDDY_TIERS,
  buddyPath,
  EMAIL_BADGE,
  EMAIL_BUDDY,
  EMAIL_SCHEMES,
  sliceHeight,
} from '../src/shared/email-art.ts';
import { ROW_BRAND } from '../src/shared/row-brands.ts';
import { decodePng } from './lib/png.ts';

const root = resolve(import.meta.dirname, '..');

// Regenerate with `node tools/build-email-art.ts` when these fail after an art or size change.
describe('public/email buddy PNGs', () => {
  const expected = new Set<string>();
  for (const tier of BUDDY_TIERS)
    for (const mood of EMAIL_BUDDY[tier].moods)
      for (const scheme of EMAIL_SCHEMES)
        for (const slice of BUDDY_SLICES)
          for (const density of [2, 3] as const) {
            const path = buddyPath(tier, mood, scheme, slice, density);
            expected.add(path.slice('/email/'.length));
            it(`${path} is the ${slice} slice at ${density}x, small and transparent`, () => {
              const file = readFileSync(resolve(root, `public${path}`));
              expect(file.length).toBeLessThan(10_000);
              const img = decodePng(file);
              const alpha = (x: number, y: number) => img.data[(y * img.width + x) * 4 + 3] ?? 0;
              expect([img.width, img.height]).toEqual([
                EMAIL_BUDDY[tier].width * density,
                sliceHeight(tier, slice) * density,
              ]);
              // The pocket's ink ends `clear` short of the right edge (the band lines it up with the body).
              const clear = EMAIL_BUDDY[tier].clear * density;
              const column = (x: number) =>
                Array.from({ length: img.height }, (_, y) => alpha(x, y)).some((a) => a > 8);
              if (slice === 'top') {
                expect(column(img.width - clear)).toBe(false);
                expect(column(img.width - clear - density)).toBe(true);
              }
              // Clear corners; ink on the seam row (the pocket's base, then the legs below it).
              expect(alpha(0, 0)).toBe(0);
              expect(alpha(img.width - 1, img.height - 1)).toBe(0);
              const row = slice === 'top' ? img.height - 2 * density : density;
              const ink = Array.from({ length: img.width }, (_, x) => alpha(x, row)).filter(
                (a) => a > 200,
              );
              expect(ink.length).toBeGreaterThan(0);
            });
          }

  it('ships exactly these files, none named with @', () => {
    expect(new Set(readdirSync(resolve(root, 'public/email')))).toEqual(
      new Set([...expected, 'plans', 'rows', 'mark', 'brands']),
    );
  });
});

// Regenerate with `npm run gen:email-icons` when these fail after an icon change.
describe('public/email plan and row icon PNGs', () => {
  const pngs = (ids: string[]) => new Set(ids.flatMap((id) => [`${id}-2x.png`, `${id}-3x.png`]));
  it('ships a 2x and a 3x PNG for every plan icon, and nothing else', () => {
    expect(new Set(readdirSync(resolve(root, 'public/email/plans')))).toEqual(
      pngs(Object.keys(PLAN_ICONS)),
    );
  });
  it('ships a 2x and a 3x PNG for every row icon but the feature-brand rows, and nothing else', () => {
    expect(new Set(readdirSync(resolve(root, 'public/email/rows')))).toEqual(
      pngs(Object.keys(ROW_ICONS).filter((k) => !(k in ROW_BRAND))),
    );
  });
});

// Apple's kit, when it lands, may change the art's aspect: the email's fixed box must follow.
describe('the email badge box', () => {
  it("keeps the PNG's aspect at its 44 px height", () => {
    const img = decodePng(readFileSync(resolve(root, `public${EMAIL_BADGE.path}`)));
    expect(EMAIL_BADGE.height).toBe(44);
    expect(
      Math.abs((EMAIL_BADGE.height * img.width) / img.height - EMAIL_BADGE.width),
    ).toBeLessThan(0.5);
  });
});
