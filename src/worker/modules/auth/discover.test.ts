import { describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { ManualClock } from '../../platform/clock.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { DISCOVER_ADDRESS_HOURLY_CAP, discoverCap, withinDiscoverCap } from './discover.ts';

const capFor = (value?: string) =>
  discoverCap(value === undefined ? {} : { SIGN_IN_DISCOVER_CAP: value });

describe('discoverCap', () => {
  it('keeps the default when unset', () => {
    expect(capFor()).toBe(DISCOVER_ADDRESS_HOURLY_CAP);
  });

  it.each(['', 'abc', '5', '10.5'])('keeps the default for %j', (value) => {
    expect(capFor(value)).toBe(DISCOVER_ADDRESS_HOURLY_CAP);
  });

  it('uses an integer of 10 or more', () => {
    expect(capFor('100000')).toBe(100000);
  });
});

describe('withinDiscoverCap', () => {
  const calls = async (cap: string | undefined, email: string, n: number) => {
    const env = await makeEnv(cap === undefined ? {} : ({ SIGN_IN_DISCOVER_CAP: cap } as object));
    const ctx = createServiceContext(env, { clock: new ManualClock() });
    const results: boolean[] = [];
    for (let i = 0; i < n; i++) results.push(await withinDiscoverCap(ctx, email, '203.0.113.7'));
    return results;
  };

  it('refuses the 11th call in an hour by default', async () => {
    const results = await calls(undefined, 'default-cap@example.test', 11);
    expect(results.slice(0, 10).every(Boolean)).toBe(true);
    expect(results[10]).toBe(false);
  });

  it('keeps the 11th call within a raised cap', async () => {
    const results = await calls('100000', 'raised-cap@example.test', 11);
    expect(results.every(Boolean)).toBe(true);
  });
});
