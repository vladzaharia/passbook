import { describe, expect, it } from 'vitest';
import { ENTITLEMENT_KEYS, presetValues } from './contracts/entitlements.ts';
import { COMPARE_ROWS, NOT_COMPARED } from './copy/plans.ts';
import { OPTION_KEYS, optionLines } from './entitlement-options.ts';
import { planFacts } from './plan-facts.ts';

describe('planFacts', () => {
  it('reads numbers, no limit and off from the values', () => {
    expect(planFacts(presetValues('standard'))).toEqual({
      passes: null,
      templates: 10,
      google: true,
      samsung: true,
      print: true,
      nfc: 'basic',
      footer: 'quiet',
      liveCode: 'foil',
    });
    expect(planFacts(presetValues('legacy'))).toMatchObject({
      passes: null,
      templates: null,
      nfc: 'secure',
      footer: 'none',
    });
    expect(planFacts(presetValues('trial'))).toMatchObject({
      google: true,
      samsung: false,
      print: false,
      nfc: 'off',
      footer: 'full',
    });
    expect(planFacts(presetValues('developer')).passes).toBe(0);
  });

  it('fails closed on a missing or invalid value', () => {
    expect(planFacts({})).toEqual({
      passes: 0,
      templates: 0,
      google: false,
      samsung: false,
      print: false,
      nfc: 'off',
      footer: 'full',
      liveCode: 'none',
    });
    expect(
      planFacts({ 'passes.live': -4, nfc: 'huge', 'brand.mark': 'tiny', 'wallet.google': 2 }),
    ).toMatchObject({ passes: 0, nfc: 'off', footer: 'full', google: false });
  });

  it('names each footer level a plan can allow', () => {
    for (const [preset, level] of [
      ['premium', 'none'],
      ['standard', 'quiet'],
      ['trial', 'full'],
    ] as const)
      expect(planFacts(presetValues(preset)).footer).toBe(level);
  });

  it('reads LiveCode from both keys: Foil Run from Season Pass, brand colours from Backstage', () => {
    for (const [preset, fact] of [
      ['trial', 'none'],
      ['starter', 'none'],
      ['standard', 'foil'],
      ['business', 'brand'],
      ['premium', 'brand'],
      ['personal', 'none'],
    ] as const)
      expect(planFacts(presetValues(preset)).liveCode, preset).toBe(fact);
    expect(planFacts({ 'brand.liveCode': 1 }).liveCode).toBe('none');
  });
});

describe('compare rows', () => {
  it('lists every registry key once: compared, or left out with a reason', () => {
    const keys = COMPARE_ROWS.flatMap((g) => g.rows.map((r) => r.key));
    const compared = [...new Set(keys)];
    const left = Object.keys(NOT_COMPARED);
    expect([...compared, ...left].sort()).toEqual([...ENTITLEMENT_KEYS].sort());
  });

  it('gives a split feature one row per option and every other key one row', () => {
    const rows = COMPARE_ROWS.flatMap((g) => g.rows);
    for (const key of OPTION_KEYS) {
      const own = rows.filter((r) => r.key === key);
      expect(own.map((r) => r.option)).toEqual(optionLines(key)?.map((l) => l.id));
    }
    const plain = rows.filter((r) => r.kind !== 'option').map((r) => r.key);
    expect(new Set(plain).size).toBe(plain.length);
  });
});
