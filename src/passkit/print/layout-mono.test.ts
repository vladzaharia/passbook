/** Mono invariants (02 1.7): no dot screen or blend, and no fill without an outline. */
import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { EVERY, EXTRAS, inputFor } from './layout-fixtures.ts';
import type { SceneItem } from './scene.ts';

const flat = (items: SceneItem[]): SceneItem[] =>
  items.flatMap((i) => (i.type === 'group' || i.type === 'clip' ? [i, ...flat(i.items)] : [i]));

const white = (c: string) => ['#fff', '#ffffff'].includes(c.toLowerCase());
const black = (c: string) => ['#000', '#000000'].includes(c.toLowerCase());

/** Every way a mono scene may break 02 1.7. */
function violations(items: SceneItem[]): string[] {
  const out: string[] = [];
  for (const i of flat(items)) {
    if (i.type === 'rect') {
      if (typeof i.fill !== 'string') out.push('gradient');
      else if (!white(i.fill) && !i.stroke && !black(i.fill))
        out.push(`fill ${i.fill} without an outline`);
      else if (!white(i.fill) && i.w * i.h > 100) out.push('solid area over 10 x 10 mm');
    }
    if (i.type === 'image' && !i.greyscale) out.push(`colour image ${i.ref}`);
    if (i.type === 'image' && (i.opacity !== undefined || i.fade)) out.push('screened image');
    if (i.type === 'path' && i.fill && !white(i.fill) && !i.stroke) out.push('path fill');
    if (i.type === 'text' && i.color.toLowerCase() !== '#000000') out.push(`text ${i.color}`);
  }
  return out;
}

describe('mono invariants', () => {
  it.each(['cr80', 'cr80p', 'half', 'a4', 'stub'] as const)('%s: none broken', (size) => {
    const base = inputFor(EXTRAS, size, { ink: 'mono', faces: 'both', mode: 'test' });
    const roles = { ...base.content.roles, back: ['Parking is free.', 'Bring photo ID.'] };
    const scene = layoutScene({ ...base, content: { ...base.content, roles } });
    const items = scene.pages.flatMap((p) => flat(p.items));
    // EVERY has formats for the card and half sizes only.
    if (size === 'cr80' || size === 'half') {
      expect(items.some((i) => i.type === 'text' && i.outline)).toBe(true);
      expect(items.filter((i) => i.type === 'path').length).toBeGreaterThan(3);
    }
    expect(scene.pages.flatMap((p) => violations(p.items))).toEqual([]);
  });

  it('catches a solid fill with no outline, so the check can fail', () => {
    const solid: SceneItem = { type: 'rect', x: 0, y: 0, w: 5, h: 5, fill: '#1d3557' };
    expect(violations([solid])).toEqual(['fill #1d3557 without an outline']);
  });

  it('colour mode is not held to it', () => {
    const scene = layoutScene(inputFor(EVERY, 'cr80'));
    expect(scene.pages.flatMap((p) => violations(p.items)).length).toBeGreaterThan(0);
  });
});
