import { describe, expect, it } from 'vitest';
import { cutsOf, linesOf } from './publish-changes.tsx';

const cell = (key: string, before: unknown, after: unknown) =>
  ({ path: `planValues.p1.${key}`, before, after }) as never;

describe('linesOf', () => {
  it('is one line per changed option', () => {
    expect(linesOf(cell('nfc', 'basic', 'secure'))).toEqual([
      { id: 'planValues.p1.nfc#nfc#secure', label: 'Secure NFC tags', before: 'Off', after: 'On' },
    ]);
  });

  it('falls back to the whole value when no option changed', () => {
    const lines = linesOf(cell('connectors', ['demo'], ['demo', 'mystery']));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      label: 'Connectors',
      before: 'demo',
      after: 'demo, mystery',
    });
    expect(linesOf(cell('api.keys', 1, 2))[0]).toMatchObject({ before: '1', after: '2' });
  });

  it('prints nothing for a reorder, or no value against an empty block list', () => {
    expect(linesOf(cell('connectors', ['a', 'b'], ['b', 'a']))).toEqual([]);
    expect(linesOf(cell('templates.stylesBlocked', undefined, []))).toEqual([]);
  });

  it('heads the block list Pass styles', () => {
    expect(linesOf(cell('templates.stylesBlocked', [], ['coupon']))[0]?.label).toBe('Coupons');
  });
});

describe('cutsOf', () => {
  it('flags a smaller limit', () => {
    expect(cutsOf([cell('nfc.tags', 100, 50)])).toEqual({
      limits: true,
      features: false,
      caps: [],
    });
  });

  it('names a cap that replaces no limit, with no notice', () => {
    expect(cutsOf([cell('nfc.tags', null, 50)])).toEqual({
      limits: false,
      features: false,
      caps: ['nfc.tags'],
    });
  });

  it('flags a flag turned off and a level lowered', () => {
    expect(cutsOf([cell('nfc.lending', 1, 0)]).features).toBe(true);
    expect(cutsOf([cell('nfc', 'secure', 'basic')]).features).toBe(true);
  });

  it('ignores raises, new values and a limit made unlimited', () => {
    expect(cutsOf([cell('nfc.tags', 50, 100)])).toEqual({
      limits: false,
      features: false,
      caps: [],
    });
    expect(cutsOf([cell('nfc.tags', 50, null)]).limits).toBe(false);
    expect(cutsOf([cell('nfc.tags', undefined, 50)]).caps).toEqual([]);
    expect(cutsOf([cell('nfc.lending', 0, 1), cell('nfc', 'basic', 'secure')]).features).toBe(
      false,
    );
  });
});
