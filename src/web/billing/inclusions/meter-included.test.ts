import { describe, expect, it } from 'vitest';
import { planFixture } from '@/web/admin/plan/plan-fixtures.ts';
import { includedByKey, keyOfMeter } from './meter-included.ts';

const sub = (planId: string) => ({
  planId,
  interval: 'month' as const,
  catalogVersion: 1,
  startsOn: '2026-01-01',
  priceMinor: 100,
  meters: {
    live_passes: { kind: 'blocks' as const, included: 7500, blockSize: 2500, blockMinor: 1500 },
    passes_issued: { kind: 'hard' as const, included: 100 },
    emails: { kind: 'agreed' as const },
    scans: { kind: 'review' as const, upTo: 9 },
  },
});

describe('meter to key', () => {
  it('maps the billed meters and nothing else', () => {
    expect(keyOfMeter('live_passes')).toBe('passes.live');
    expect(keyOfMeter('passes_issued')).toBe('passes.issuedPerMonth');
    expect(keyOfMeter('emails')).toBe('email.perMonth');
    expect(keyOfMeter('scans')).toBeUndefined();
  });
  it('gives the included amount of blocks and hard terms', () => {
    expect(includedByKey(planFixture({ subscription: sub('standard') }))).toEqual({
      'passes.live': 7500,
      'passes.issuedPerMonth': 100,
    });
  });
  it('gives nothing on drift, without terms or without a plan', () => {
    expect(includedByKey(planFixture({ subscription: sub('trial') }))).toEqual({});
    expect(
      includedByKey(planFixture({ subscription: { ...sub('standard'), meters: null } })),
    ).toEqual({});
    expect(includedByKey(planFixture({ subscription: null }))).toEqual({});
    expect(includedByKey(undefined)).toEqual({});
  });
});
