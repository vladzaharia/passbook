import { describe, expect, it } from 'vitest';
import { EMPTY, list, note, terms } from './blocks/fit-fixtures.ts';
import { layoutScene } from './layout.ts';
import { inline } from './layout-data-fixtures.ts';
import { inputFor, REGIONS } from './layout-fixtures.ts';

const round = (_: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
const golden = (name: string, scene: unknown) =>
  expect(`${inline(JSON.stringify(scene, round, 2))}\n`).toMatchFileSnapshot(
    `__golden__/${name}.json`,
  );

/** More than any region holds: lists cut, terms and notes move down the chain, the last drops. */
const LONG = {
  ...EMPTY,
  lead: [note('l1', 'Lead note one'), note('l2', 'Lead note two')],
  details: [
    note('d0', 'Band', { emphasis: 'band' }),
    note('da', 'Accent', { emphasis: 'accent' }),
    list('d1', 12),
    list('d2', 12),
    note('d3'),
    terms('d4'),
  ],
  info: [list('i1', 12), note('i2'), note('i3')],
  foot: [note('f1'), terms('f2'), note('f3')],
};

describe('fitter goldens: the regions fixture with long lists', () => {
  it.each([
    ['card-landscape', 'cr80'],
    ['card-portrait', 'cr80p'],
    ['strip', 'stub'],
    ['half', 'half'],
    ['page', 'letter'],
  ] as const)('%s, colour and mono', async (name, size) => {
    await golden(`fit-${name}`, layoutScene(inputFor(REGIONS, size, { blocks: LONG })));
    await golden(
      `fit-${name}-mono`,
      layoutScene(inputFor(REGIONS, size, { blocks: LONG, ink: 'mono' })),
    );
  });
});
