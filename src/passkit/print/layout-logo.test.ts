import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { designOf } from './layout-data-fixtures.ts';
import { inputFor } from './layout-fixtures.ts';

const logo = { id: 'logo', type: 'logo', box: { l: 4, t: 4, w: 10, h: 10 } };
const ground = (role: string) => ({
  id: 'ground',
  type: 'fill',
  role,
  z: -1,
  bleed: true,
  box: { l: 0, t: 0, r: 0, b: 0 },
});

/** The colour of the logo's initials when the face is drawn with these slots. */
function initialsInk(slots: object[]): string | undefined {
  const input = inputFor(designOf(slots), 'cr80', { faces: 'front', images: {} });
  const items = layoutScene(input).pages.flatMap((p) => p.items);
  return items.find((i) => i.type === 'text')?.color;
}

describe('logo initials with no plate', () => {
  it('keeps fg on the pass colour', () => {
    expect(initialsInk([ground('bg'), logo])).toBe('#ffffff');
  });

  it('turns to ink when the face under it is paper and fg is white', () => {
    expect(initialsInk([ground('paper'), logo])).toBe('#000000');
  });
});
