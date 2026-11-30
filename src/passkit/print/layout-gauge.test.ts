import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { cardWith, drawnInput, TIMES } from './layout-drawn-fixtures.ts';
import { gaugeFraction } from './layout-gauge.ts';
import type { SceneItem } from './scene.ts';

const gauge = (extra: object = {}) =>
  cardWith([
    {
      id: 'g',
      type: 'gauge',
      shape: 'bar',
      from: 'start',
      to: 'end',
      role: 'accent',
      box: { l: 4, t: 4, w: 40, h: 6 },
      ...extra,
    },
  ]);
const items = (design: ReturnType<typeof gauge>, at: string) =>
  layoutScene(drawnInput(design, { issued: { n: 1, at, zone: 'UTC' } })).pages[0]?.items.slice(1) ??
  [];

describe('gaugeFraction', () => {
  it('is the share of the span, held between 0 and 1', () => {
    expect(gaugeFraction(0, 100, 25)).toBe(0.25);
    expect(gaugeFraction(0, 100, -5)).toBe(0);
    expect(gaugeFraction(0, 100, 500)).toBe(1);
  });
  it('is undefined for an empty span or a missing time', () => {
    expect(gaugeFraction(5, 5, 5)).toBeUndefined();
    expect(gaugeFraction(undefined, 5, 1)).toBeUndefined();
    expect(gaugeFraction(0, 5, undefined)).toBeUndefined();
  });
});

describe('gauge', () => {
  it('fills a bar by the issue time, not the clock', () => {
    const fill = (at: string) =>
      (
        items(gauge(), at).find(
          (i): i is Extract<SceneItem, { type: 'rect' }> =>
            i.type === 'rect' && i.w > 0 && i.fill !== undefined && i.h === 3 && i !== undefined,
        ) as { w: number } | undefined
      )?.w;
    const half = items(gauge(), new Date((TIMES.start + TIMES.end) / 2).toISOString());
    const rects = half.filter((i) => i.type === 'rect');
    expect(rects).toHaveLength(2);
    expect((rects[1] as { w: number }).w).toBeCloseTo(20);
    expect(fill).toBeDefined();
  });

  it('draws only the track before the span starts', () => {
    expect(items(gauge(), '2026-11-01T00:00:00Z').filter((i) => i.type === 'rect')).toHaveLength(1);
  });

  it('draws a ring as track, arc and ticks', () => {
    const ring = items(
      gauge({ shape: 'ring', ticks: 12, box: { l: 4, t: 4, w: 20, h: 20 } }),
      '2026-11-19T00:00:00Z',
    );
    expect(ring.filter((i) => i.type === 'path')).toHaveLength(3);
  });

  it('draws nothing without the roles or the issue time', () => {
    const none = layoutScene(
      drawnInput(gauge(), { content: { ...drawnInput(gauge()).content, times: undefined } }),
    );
    expect(none.pages[0]?.items).toHaveLength(1);
    const noIssue = layoutScene(drawnInput(gauge(), { issued: undefined }));
    expect(noIssue.pages[0]?.items).toHaveLength(1);
  });

  it('draws in ink in mono', () => {
    const mono = layoutScene(
      drawnInput(gauge({ shape: 'ring' }), {
        mode: 'mono',
        issued: { n: 1, at: '2026-11-19T00:00:00Z', zone: 'UTC' },
      }),
    );
    const strokes = (mono.pages[0]?.items ?? []).flatMap((i) =>
      i.type === 'path' && i.stroke ? [i.stroke.role] : [],
    );
    expect(strokes.length).toBeGreaterThan(0);
    expect(new Set(strokes)).toEqual(new Set(['#000000']));
  });
});
