import { describe, expect, it } from 'vitest';
import { BUDDY_MM } from '../../shared/paper-buddy.ts';
import { layoutFaces } from './layout.ts';
import { EVERY, inputFor } from './layout-fixtures.ts';
import type { SceneItem } from './scene.ts';
import { PrintDesignSchema } from './schema.ts';

function withBuddy(w: number, pose?: string) {
  const half = EVERY.formats.half;
  const slots = [
    ...(half?.front?.slots ?? []),
    { id: 'buddy', type: 'buddy', ...(pose ? { pose } : {}), box: { l: 10, t: 110, w, h: 30 } },
  ];
  return PrintDesignSchema.parse({
    ...EVERY,
    formats: { half: { ...half, front: { ...half?.front, slots } } },
  });
}

const buddy = (design: ReturnType<typeof withBuddy>, mono = false) =>
  layoutFaces(inputFor(design, 'half', mono ? { ink: 'mono' } : {})).faces[0]?.slots.find(
    (s) => s.placed.slot.id === 'buddy',
  )?.drawn;

function flat(items: SceneItem[]): SceneItem[] {
  return items.flatMap((i) =>
    i.type === 'group' || i.type === 'clip' ? [i, ...flat(i.items)] : [i],
  );
}

describe('buddy', () => {
  it('draws within the allowed width, keeping the art ratio', () => {
    const drawn = buddy(withBuddy(40));
    expect(drawn?.h).toBeCloseTo((BUDDY_MM.max * 80) / 96, 6);
    const rects = flat(drawn?.items ?? []).filter((i) => i.type === 'rect');
    expect(rects.length).toBeGreaterThan(5);
    for (const r of rects) if (r.type === 'rect') expect(r.x).toBeLessThanOrEqual(10 + 40);
  });

  it('draws nothing in a box narrower than the minimum', () => {
    expect(buddy(withBuddy(BUDDY_MM.min - 1))).toBeUndefined();
  });

  it('is the line version in mono: white passes, black outline and face', () => {
    const all = flat(buddy(withBuddy(40, 'wave'), true)?.items ?? []);
    const fills = all.flatMap((i) =>
      i.type === 'rect' && typeof i.fill === 'string' ? [i.fill] : [],
    );
    expect(new Set(fills)).toEqual(new Set(['#fff', '#000']));
    for (const i of all)
      if (i.type === 'rect' && i.fill === '#fff') expect(i.stroke?.role).toBe('#000');
  });
});

describe.each(['wave', 'happy', 'coupon', 'ready'] as const)('buddy pose %s', (pose) => {
  const k = BUDDY_MM.max / 96;
  const groups = (mono: boolean) =>
    flat(buddy(withBuddy(40, pose), mono)?.items ?? []).filter(
      (i) => i.type === 'group' && i.rotate !== undefined,
    );

  it.each([false, true])('draws three 22-unit passes with a stitch (mono %s)', (mono) => {
    const all = flat(buddy(withBuddy(40, pose), mono)?.items ?? []);
    const passes = all.filter((i) => i.type === 'rect' && Math.abs(i.w - 22 * k) < 1e-9);
    expect(passes).toHaveLength(3);
    expect(all.filter((i) => i.type === 'line' && i.dash)).toHaveLength(4);
    expect(groups(mono)).toHaveLength(3);
  });

  it('puts the pose mark on the top pass in the mark colour, in both pens', () => {
    for (const mono of [false, true]) {
      const onPasses = groups(mono).flatMap((g) => (g.type === 'group' ? g.items : []));
      const marks = onPasses.filter(
        (i) => i.type === 'path' && i.stroke?.role === (mono ? '#000' : '#fff'),
      );
      expect(marks).toHaveLength(pose === 'coupon' ? 3 : pose === 'ready' ? 1 : 0);
      for (const m of marks) expect(m.type === 'path' && m.d).not.toMatch(/NaN/);
    }
  });

  it('has a highlight on each pass in colour and none in mono', () => {
    const light = (mono: boolean) =>
      groups(mono)
        .flatMap((g) => (g.type === 'group' ? g.items : []))
        .filter((i) => i.type === 'path' && i.stroke?.role !== (mono ? '#000' : '#fff'));
    expect(light(true)).toHaveLength(0);
    expect(light(false).length).toBeGreaterThanOrEqual(3);
  });
});
