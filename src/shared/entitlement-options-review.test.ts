import { describe, expect, it } from 'vitest';
import { PASS_STYLES } from '@/passkit/types.ts';
import { entitledValue } from '@/shared/contracts/entitlements/registry.ts';
import { OPTION_FEATURE_LABEL } from '@/shared/copy/entitlement-options.ts';
import {
  featureLabel,
  optionLines,
  optionRows,
  optionSummary,
  rawChange,
  readOption,
  sameOptionValue,
  writeOption,
} from './entitlement-options.ts';

const line = (key: string, id: string) =>
  optionLines(key)?.find((l) => l.id === `${key}#${id}`) ?? expect.fail(`no line ${id}`);

describe('pass styles heading and summary', () => {
  it('heads the block list "Pass styles", other split features keep their label', () => {
    expect(OPTION_FEATURE_LABEL['templates.stylesBlocked']).toBe('Pass styles');
    expect(featureLabel('templates.stylesBlocked')).toBe('Pass styles');
    expect(featureLabel('connectors')).not.toBe('Pass styles');
  });
  it('reads All when nothing is blocked, None when everything is, else the allowed', () => {
    expect(optionSummary('templates.stylesBlocked', [])).toBe('All');
    expect(optionSummary('templates.stylesBlocked', undefined)).toBe('All');
    expect(optionSummary('templates.stylesBlocked', ['*'])).toBe('None');
    expect(optionSummary('templates.stylesBlocked', [...PASS_STYLES])).toBe('None');
    expect(optionSummary('templates.stylesBlocked', ['coupon'])).not.toContain('Coupons');
  });
  it('lists the styles by label', () => {
    const labels = optionLines('templates.stylesBlocked')?.map((l) => l.label);
    expect(labels).toEqual([...(labels ?? [])].sort());
    expect(labels?.[0]).toBe('Boarding passes');
  });
});

describe('reads agree with the server list match', () => {
  const entriesList = ['*', 'x', 'x/*', 'x/y', 'x/z', 'y', 'y/*', 'coupon', 'coupon/*', 'coupon/a'];
  it('pass styles: blocked exactly when the server denies', () => {
    for (const style of PASS_STYLES)
      for (const e of [...entriesList, style, `${style}/*`, `${style}/a`]) {
        const server = entitledValue('templates.stylesBlocked', [e], style);
        const read = readOption(line('templates.stylesBlocked', style), [e]).state === 'on';
        expect([style, e, read]).toEqual([style, e, server]);
      }
  });
  it('connectors: a bare type or type/* is on like the server, type/recipe is limited', () => {
    for (const e of ['*', 'shopify', 'shopify/*', 'shopify/orders', 'csv-url', 'other/*']) {
      const server = entitledValue('connectors', [e], 'shopify');
      const read = readOption(line('connectors', 'shopify'), [e]);
      expect([e, read.state === 'on']).toEqual([e, server]);
    }
  });
  it('turning a style on removes exactly the entries that block it', () => {
    const l = line('templates.stylesBlocked', 'coupon');
    expect(writeOption(l, ['coupon/a', 'coupon/*', 'coupon'], { state: 'on' })).toEqual([
      'coupon/a',
    ]);
  });
});

describe('a change that moves no line', () => {
  it('prints the raw entries on both sides, None for empty', () => {
    expect(rawChange('connectors', ['demo'], ['demo', 'mystery'])).toEqual({
      from: 'demo',
      to: 'demo, mystery',
    });
    expect(rawChange('connectors', ['shopify'], ['shopify/*'])).toEqual({
      from: 'shopify',
      to: 'shopify/*',
    });
    expect(rawChange('connectors', [], ['mystery'])).toEqual({ from: 'None', to: 'mystery' });
  });
  it('prints nothing for a reorder, and for no value against [] on the block list', () => {
    expect(rawChange('connectors', ['a', 'b'], ['b', 'a'])).toBeUndefined();
    expect(sameOptionValue('templates.stylesBlocked', undefined, [])).toBe(true);
    expect(rawChange('templates.stylesBlocked', undefined, [])).toBeUndefined();
  });
});

describe('unknown connector types on read-only rows', () => {
  it('shows each as its own line named in words', () => {
    const rows = optionRows('connectors', ['demo', 'mystery-type/x']) ?? [];
    const row = rows.find((r) => r.line.connector === 'mystery-type');
    expect(row?.line.label).toBe('Mystery type');
    expect(row?.read).toMatchObject({ state: 'limited', recipes: ['x'] });
  });
  it('editors keep the lines to the types this build knows', () => {
    expect(optionLines('connectors')?.some((l) => l.connector === 'mystery-type')).toBe(false);
  });
});
