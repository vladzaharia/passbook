import { describe, expect, it } from 'vitest';
import { linesOf } from './publish-changes.tsx';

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
    expect(lines[0]?.label).toBe('Connectors');
    expect(linesOf(cell('api.keys', 1, 2))[0]).toMatchObject({ before: '1', after: '2' });
  });
});
