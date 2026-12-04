import { describe, expect, it } from 'vitest';
import { linesOf, lowersLimit } from './publish-changes.tsx';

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

describe('lowersLimit', () => {
  it('is true when a limit goes down or loses its unlimited value', () => {
    expect(lowersLimit([cell('passes.live', 100, 50)])).toBe(true);
    expect(lowersLimit([cell('passes.live', null, 50)])).toBe(true);
  });

  it('is false for a raise, a new value or a non-limit change', () => {
    expect(lowersLimit([cell('passes.live', 50, 100)])).toBe(false);
    expect(lowersLimit([cell('passes.live', undefined, 50)])).toBe(false);
    expect(lowersLimit([cell('nfc', 'secure', 'basic')])).toBe(false);
  });
});
