import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { inline } from './layout-data-fixtures.ts';
import { ALTERNATE, EVERY, inputFor, REGIONS, SIGNATURE } from './layout-fixtures.ts';

const round = (_: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
const golden = (name: string, scene: unknown) =>
  expect(`${inline(JSON.stringify(scene, round, 2))}\n`).toMatchFileSnapshot(
    `__golden__/${name}.json`,
  );

describe('golden scenes', () => {
  it.each([
    ['signature-card', inputFor(SIGNATURE, 'cr80')],
    ['signature-card-thin', inputFor(SIGNATURE, 'cr80', { options: { band: 'thin' } })],
    ['signature-solo', inputFor(SIGNATURE, 'cr80', { faces: 'front' })],
    ['signature-half', inputFor(SIGNATURE, 'half')],
    ['alternate-card', inputFor(ALTERNATE, 'cr80')],
    ['every-card', inputFor(EVERY, 'cr80')],
    ['every-solo', inputFor(EVERY, 'cr80', { faces: 'front' })],
    ['every-half', inputFor(EVERY, 'half')],
    ['every-half-mono', inputFor(EVERY, 'half', { ink: 'mono' })],
    ['every-card-mono', inputFor(EVERY, 'cr80', { ink: 'mono' })],
    ['regions-card-landscape', inputFor(REGIONS, 'cr80')],
    ['regions-card-portrait', inputFor(REGIONS, 'cr80p')],
    ['regions-strip', inputFor(REGIONS, 'stub')],
    ['regions-half', inputFor(REGIONS, 'half')],
    ['regions-page', inputFor(REGIONS, 'letter')],
  ] as const)('%s', async (name, input) => {
    await golden(name, layoutScene(input));
  });

  it('is pure: the same input gives the same scene', () => {
    const input = inputFor(EVERY, 'cr80');
    expect(layoutScene(input)).toEqual(layoutScene(input));
  });

  it('lays out card faces in order and paper as one page', () => {
    expect(layoutScene(inputFor(SIGNATURE, 'cr80')).pages.map((p) => p.face)).toEqual([
      'front',
      'back',
    ]);
    expect(
      layoutScene(inputFor(SIGNATURE, 'cr80', { faces: 'front' })).pages.map((p) => p.face),
    ).toEqual(['solo']);
    const half = layoutScene(inputFor(SIGNATURE, 'half'));
    expect(half.pages.map((p) => [p.face, p.wMm, p.hMm])).toEqual([['front', 210, 148]]);
  });

  it('shows a slot only while its option holds', () => {
    const wide = layoutScene(inputFor(SIGNATURE, 'cr80')).pages[0]?.items.length ?? 0;
    const thin = layoutScene(inputFor(SIGNATURE, 'cr80', { options: { band: 'thin' } }));
    expect(thin.pages[0]?.items.length).toBe(wide - 1);
  });

  it('flags text it could not set in either font', () => {
    const input = inputFor(SIGNATURE, 'cr80', {
      content: { roles: { title: 'Night \u{1F600}' }, brand: 'Harbour' },
    });
    expect(layoutScene(input).lossy).toBe(true);
    expect(layoutScene(inputFor(SIGNATURE, 'cr80')).lossy).toBe(false);
  });
});
