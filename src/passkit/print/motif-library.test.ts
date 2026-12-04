import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { cardWith, drawnInput, MOTIFS } from './layout-drawn-fixtures.ts';

const IDS = [
  'rosette',
  'phone-frame',
  'calendar-rings',
  'linked-rings',
  'beams',
  'towers',
  'aurora',
  'sunburst',
  'route-arc',
  'seat-map',
  'site-plan',
  'entrance-plan',
  'street-map',
  'guilloche',
  'bar',
  'ruled',
  'ruled-paper',
  'ruled-dot',
];

describe('the motif library', () => {
  it('holds every drawing', () => {
    expect([...MOTIFS.keys()].sort()).toEqual([...IDS].sort());
  });

  it.each(IDS)('%s draws in colour and as mono outlines', (id) => {
    const design = cardWith([
      { id: 'm', type: 'motif', motif: id, mono: 'stroke', box: { l: 4, t: 4, w: 30, h: 30 } },
    ]);
    const drawn = (over = {}) =>
      layoutScene(drawnInput(design, over))
        .pages[0]?.items.flatMap((i) => (i.type === 'clip' ? i.items : [i]))
        .filter((i) => i.type === 'path');
    const colour = drawn();
    const mono = drawn({ ink: 'mono' });
    expect(colour?.length).toBe(MOTIFS.get(id)?.paths.length);
    expect(mono?.length).toBe(colour?.length);
  });

  it.each(['seat-map', 'site-plan', 'entrance-plan', 'route-arc'])(
    '%s has named paths to highlight',
    (id) => {
      expect(MOTIFS.get(id)?.paths.filter((p) => p.id).length).toBeGreaterThan(2);
    },
  );
});
