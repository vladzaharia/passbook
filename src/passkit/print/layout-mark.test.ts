import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { EVERY, inputFor } from './layout-fixtures.ts';
import type { SceneItem } from './scene.ts';

const marks = <D>(items: SceneItem<D>[]) =>
  items.filter(
    (i) => i.type === 'clip' && i.items.some((g) => g.type === 'group' && g.rotate === -24),
  );

describe('test watermark', () => {
  it('goes on every face of a Test print, below the code tile', () => {
    const scene = layoutScene(inputFor(EVERY, 'cr80', { mode: 'test' }));
    expect(scene.pages).toHaveLength(2);
    for (const page of scene.pages) {
      const [clip] = marks(page.items);
      expect(clip?.type === 'clip' && clip.items).toHaveLength(3);
      expect(clip?.type === 'clip' && clip.w).toBe(page.wMm);
    }
    const front = scene.pages[0]?.items ?? [];
    const at = front.indexOf(marks(front)[0] as SceneItem<string>);
    const tile = front.findIndex((i) => i.type === 'code');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(tile).toBeGreaterThan(at);
  });

  it('is outline-only and fits inside the face', () => {
    const page = layoutScene(inputFor(EVERY, 'cr80', { mode: 'test' })).pages[0];
    const clip = marks(page?.items ?? [])[0];
    if (clip?.type !== 'clip') throw new Error('no mark');
    for (const g of clip.items) {
      if (g.type !== 'group') continue;
      const t = g.items[0];
      if (t?.type !== 'text') throw new Error('no text');
      expect(t.outline?.width).toBe(0.35);
      expect(t.runs.map((r) => r.text).join('')).toBe('TEST · NOT VALID');
      expect(t.width * Math.cos((24 * Math.PI) / 180)).toBeLessThanOrEqual(
        (page?.wMm ?? 0) * 0.9 + 1e-6,
      );
    }
  });

  it('is absent from a live print', () => {
    for (const size of ['cr80', 'half'] as const) {
      const scene = layoutScene(inputFor(EVERY, size));
      expect(scene.pages.every((p) => marks(p.items).length === 0)).toBe(true);
    }
  });
});

describe('test watermark in mono', () => {
  it('is ink, never a grey', () => {
    const scene = layoutScene(inputFor(EVERY, 'cr80', { mode: 'test', ink: 'mono' }));
    for (const page of scene.pages) {
      const clip = marks(page.items)[0];
      if (clip?.type !== 'clip') throw new Error('no mark');
      for (const g of clip.items) {
        const t = g.type === 'group' ? g.items[0] : undefined;
        if (t?.type !== 'text') throw new Error('no text');
        expect([t.color, t.outline?.color]).toEqual(['#000000', '#000000']);
      }
    }
  });
});
