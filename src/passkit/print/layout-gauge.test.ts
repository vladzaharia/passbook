import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { cardWith, drawnInput } from './layout-drawn-fixtures.ts';
import { gaugeSpans } from './layout-gauge-scale.ts';
import type { SceneItem } from './scene.ts';

const gauge = (extra: object = {}) =>
  cardWith([
    {
      id: 'g',
      type: 'gauge',
      shape: 'bar',
      scale: 'month',
      from: 'start',
      to: 'end',
      role: 'accent',
      box: { l: 4, t: 4, w: 40, h: 6 },
      ...extra,
    },
  ]);
const ZONE = 'America/Los_Angeles';
const at = (iso: string) => Date.parse(iso);
const draw = (design: ReturnType<typeof gauge>, times: Record<string, number>, over = {}) => {
  const input = drawnInput(design, over);
  return (
    layoutScene({
      ...input,
      content: { ...input.content, times, zone: ZONE },
    }).pages[0]?.items.slice(1) ?? []
  );
};
const rects = (items: SceneItem[]) =>
  items.filter((i): i is Extract<SceneItem, { type: 'rect' }> => i.type === 'rect');

describe('gaugeSpans', () => {
  it('clock: the arc runs from the start to the end time of day, in the org zone', () => {
    // 09:00 to 15:00 Pacific on a winter day, written in UTC: 9 to 3 on the dial, so the arc wraps twelve.
    const g = gaugeSpans('clock', at('2026-11-19T17:00:00Z'), at('2026-11-19T23:00:00Z'), ZONE);
    expect(g?.spans).toEqual([
      [9 / 12, 1],
      [0, 3 / 12],
    ]);
  });
  it('clock: a time at 00:00Z is 4 pm in a Pacific org, not midnight', () => {
    const g = gaugeSpans('clock', at('2026-11-20T00:00:00Z'), at('2026-11-20T02:00:00Z'), ZONE);
    expect(g?.spans).toEqual([[4 / 12, 6 / 12]]);
  });
  it('clock: the end is the start plus the time elapsed across spring-forward and fall-back', () => {
    // 00:30 PST to 04:30 PDT on 8 Mar 2026 is three hours, not four.
    const spring = gaugeSpans(
      'clock',
      at('2026-03-08T08:30:00Z'),
      at('2026-03-08T11:30:00Z'),
      ZONE,
    );
    expect(spring?.spans).toEqual([[0.5 / 12, 3.5 / 12]]);
    // 00:30 PDT to 03:30 PST on 1 Nov 2026 is four hours, not three.
    const fall = gaugeSpans('clock', at('2026-11-01T07:30:00Z'), at('2026-11-01T11:30:00Z'), ZONE);
    expect(fall?.spans).toEqual([[0.5 / 12, 4.5 / 12]]);
  });
  it('clock: a slot crossing midnight wraps the dial', () => {
    const g = gaugeSpans('clock', at('2026-11-20T07:00:00Z'), at('2026-11-20T09:00:00Z'), ZONE);
    expect(g?.spans).toEqual([
      [11 / 12, 1],
      [0, 1 / 12],
    ]);
  });
  it('month: a midnight UTC instant is the evening before in a US zone', () => {
    const g = gaugeSpans('month', at('2026-12-01T00:00:00Z'), at('2026-12-02T00:00:00Z'), ZONE);
    expect(g?.cells).toBe(30);
  });
  it('month: plain calendar dates cross a month boundary', () => {
    const g = gaugeSpans('month', at('2026-11-28T00:00:00Z'), at('2026-12-02T00:00:00Z'), ZONE, {
      from: true,
      to: true,
    });
    expect(g?.cells).toBe(30);
    expect(g?.spans).toEqual([[27 / 30, 1]]);
  });
  it('clock: a span of 12 hours or more is a full turn; an empty one is nothing', () => {
    expect(gaugeSpans('clock', 0, 13 * 3_600_000, ZONE)?.spans).toEqual([[0, 1]]);
    expect(gaugeSpans('clock', 5, 5, ZONE)).toBeUndefined();
  });
  it('month: the covered days of the start month, through month end when the end is later', () => {
    const same = gaugeSpans('month', at('2026-11-05T20:00:00Z'), at('2026-11-10T20:00:00Z'), ZONE);
    expect(same?.cells).toBe(30);
    expect(same?.spans[0]?.[0]).toBeCloseTo(4 / 30);
    expect(same?.spans[0]?.[1]).toBeCloseTo(10 / 30);
    const spill = gaugeSpans('month', at('2026-11-25T20:00:00Z'), at('2026-12-03T20:00:00Z'), ZONE);
    expect(spill?.spans).toEqual([[24 / 30, 1]]);
  });
  it('reads the org zone, not UTC: 23:00 Pacific on the 4th is the 5th in UTC', () => {
    const g = gaugeSpans('month', at('2026-11-05T07:00:00Z'), at('2026-11-06T07:00:00Z'), ZONE);
    expect(g?.spans[0]?.[0]).toBeCloseTo(3 / 30);
  });
  it('is undefined for a missing time or a reversed span', () => {
    expect(gaugeSpans('month', undefined, 5, ZONE)).toBeUndefined();
    expect(gaugeSpans('month', 10, 5, ZONE)).toBeUndefined();
  });
});

describe('gauge', () => {
  const times = { start: at('2026-11-05T20:00:00Z'), end: at('2026-11-10T20:00:00Z') };

  it('fills the covered days of a month bar', () => {
    const r = rects(draw(gauge(), times));
    expect(r).toHaveLength(2);
    expect((r[1] as { w: number }).w).toBeCloseTo((6 / 30) * 40);
    expect((r[1] as { x: number }).x).toBeCloseTo(4 + (4 / 30) * 40);
  });

  it('draws a clock ring as track, arc and no ticks by default', () => {
    const ring = draw(gauge({ shape: 'ring', scale: 'clock', box: { l: 4, t: 4, w: 20, h: 20 } }), {
      start: at('2026-11-19T17:00:00Z'),
      end: at('2026-11-19T19:00:00Z'),
    });
    expect(ring.filter((i) => i.type === 'path')).toHaveLength(2);
  });

  it('marks a month ring with its day ticks', () => {
    const ring = draw(gauge({ shape: 'ring', box: { l: 4, t: 4, w: 20, h: 20 } }), times);
    expect(ring.filter((i) => i.type === 'path')).toHaveLength(3);
  });

  it('never reads the issue time', () => {
    const a = draw(gauge(), times, { issued: { n: 1, at: '2026-11-06T00:00:00Z', zone: 'UTC' } });
    const b = draw(gauge(), times, { issued: { n: 9, at: '2030-01-01T00:00:00Z' } });
    const none = draw(gauge(), times, { issued: undefined });
    expect(b).toEqual(a);
    expect(none).toEqual(a);
  });

  it('draws nothing without the roles', () => {
    const input = drawnInput(gauge());
    const none = layoutScene({ ...input, content: { ...input.content, times: undefined } });
    expect(none.pages[0]?.items).toHaveLength(1);
  });

  it('draws in ink in mono', () => {
    const input = drawnInput(gauge({ shape: 'ring' }), { ink: 'mono' });
    const mono = layoutScene({ ...input, content: { ...input.content, times, zone: ZONE } });
    const strokes = (mono.pages[0]?.items ?? []).flatMap((i) =>
      i.type === 'path' && i.stroke ? [i.stroke.role] : [],
    );
    expect(strokes.length).toBeGreaterThan(0);
    expect(new Set(strokes)).toEqual(new Set(['#000000']));
  });
});

describe('ledger', () => {
  it('lays a page frame out as Tabloid and turns it onto the landscape sheet', async () => {
    const { PrintDesignSchema } = await import('./schema.ts');
    const design = PrintDesignSchema.parse({
      id: 'fixture-page',
      name: 'Page',
      fits: { kinds: ['admission'] },
      formats: {
        page: {
          front: {
            slots: [{ id: 'ground', type: 'fill', role: 'paper', box: { l: 0, t: 0, r: 0, b: 0 } }],
          },
        },
      },
    } as never);
    const input = drawnInput(cardWith([]), { size: 'ledger', design });
    const page = layoutScene(input).pages[0];
    expect([page?.wMm, page?.hMm]).toEqual([431.8, 279.4]);
    expect(page?.items[0]).toMatchObject({ type: 'group', x: 431.8, y: 0, rotate: 90 });
    const inner = page?.items[0];
    const rect = inner?.type === 'group' ? inner.items.find((i) => i.type === 'rect') : undefined;
    expect(rect).toMatchObject({ w: 279.4, h: 431.8 });
  });
});
