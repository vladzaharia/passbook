import { describe, expect, it } from 'vitest';
import { PASS_STYLES } from '@/passkit/types.ts';
import { entitledValue } from '@/shared/contracts/entitlements/registry.ts';
import { OPTION_FEATURE_LABEL } from '@/shared/copy/entitlement-options.ts';
import { featureLabel, optionLines, readOption, writeOption } from './entitlement-options.ts';

const line = (key: string, id: string) =>
  optionLines(key)?.find((l) => l.id === `${key}#${id}`) ?? expect.fail(`no line ${id}`);

describe('pass styles heading', () => {
  it('heads the block list "Pass styles", other split features keep their label', () => {
    expect(OPTION_FEATURE_LABEL['templates.stylesBlocked']).toBe('Pass styles');
    expect(featureLabel('templates.stylesBlocked')).toBe('Pass styles');
    expect(featureLabel('connectors')).not.toBe('Pass styles');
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

describe('unknown connector types in editors', () => {
  it('editors keep the lines to the types this build knows', () => {
    expect(optionLines('connectors')?.some((l) => l.connector === 'mystery-type')).toBe(false);
  });
});
