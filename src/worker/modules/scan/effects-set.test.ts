import { describe, expect, it } from 'vitest';
import type { TemplateManifest } from '../../../passkit/types.ts';
import type { ResolvedScanAction } from '../../../shared/scan-defaults.ts';
import { movesAmount, ScanEffectStop, valueEffect } from './effects-value.ts';

const manifest = {
  schema: 1,
  name: 'Seats',
  inputs: { type: 'object', properties: { seats: { type: 'integer', minimum: 0, maximum: 50 } } },
} as unknown as TemplateManifest;
const set = (value?: number) =>
  ({
    id: 'set',
    kind: 'set',
    input: 'seats',
    ...(value === undefined ? {} : { value }),
  }) as unknown as ResolvedScanAction;
const run = (a: ResolvedScanAction, body: { value?: unknown }, cap?: number) =>
  valueEffect(a, manifest, { personalization: { seats: 10 }, status: 'active' }, body, cap);

describe('a set against the waiting release maximum', () => {
  it('refuses a number above it with card_full, and allows one at or under it', () => {
    expect(() => run(set(), { value: 31 }, 30)).toThrow(ScanEffectStop);
    expect(run(set(), { value: 31 }, 31).after).toBe(31);
    expect(run(set(), { value: 30 }, 30).after).toBe(30);
  });
  it('names the reason and the value now', () => {
    try {
      run(set(), { value: 40 }, 30);
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({ reason: 'card_full', have: 10 });
    }
  });
  it('sets freely with no pending release', () => {
    expect(run(set(), { value: 45 }).after).toBe(45);
  });
});

describe('what a set spends of the daily amount', () => {
  it('counts a number staff enter, not a template-fixed value or a non-number', () => {
    expect(movesAmount(set(), 5)).toBe(true);
    expect(movesAmount(set(10), 10)).toBe(false);
    expect(movesAmount(set(), 'Gold')).toBe(false);
  });
});
