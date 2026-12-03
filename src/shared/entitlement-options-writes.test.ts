import { describe, expect, it } from 'vitest';
import { PASS_STYLES } from '@/passkit/types.ts';
import { PASS_STYLE_LABEL } from '@/shared/copy/entitlement-options.ts';
import {
  type OptionLine,
  optionLines,
  optionSummary,
  parseRecipes,
  readOption,
  sameValue,
  writeOption,
} from './entitlement-options.ts';

const line = (key: string, id: string): OptionLine =>
  optionLines(key)?.find((l) => l.id === `${key}#${id}`) ?? expect.fail(`no line ${id}`);
const on = { state: 'on' as const };
const off = { state: 'off' as const };

describe('pass styles', () => {
  it('has a line and a label for every pass style', () => {
    expect(optionLines('templates.stylesBlocked')?.map((l) => l.style)).toEqual(
      [...PASS_STYLES].sort((a, b) => PASS_STYLE_LABEL[a].localeCompare(PASS_STYLE_LABEL[b])),
    );
    for (const s of PASS_STYLES) expect(PASS_STYLE_LABEL[s]).toBeTruthy();
    expect(PASS_STYLE_LABEL.posterGeneric).toBe('Poster passes');
  });

  it('from * turning one style on leaves every other style blocked', () => {
    for (const style of PASS_STYLES) {
      const value = writeOption(line('templates.stylesBlocked', style), ['*'], on);
      const states = PASS_STYLES.map((s) => [
        s,
        readOption(line('templates.stylesBlocked', s), value).state,
      ]);
      expect(Object.fromEntries(states)).toEqual(
        Object.fromEntries(PASS_STYLES.map((s) => [s, s === style ? 'on' : 'off'])),
      );
    }
  });

  it('reads and clears exactly the entries the server matches', () => {
    const l = line('templates.stylesBlocked', 'coupon');
    expect(readOption(l, ['coupon/*']).state).toBe('off');
    expect(readOption(l, ['coupon/x']).state).toBe('on');
    expect(writeOption(l, ['generic', 'coupon/*', 'coupon/x', 'coupon'], on)).toEqual([
      'generic',
      'coupon/x',
    ]);
  });

  it('blocks by appending and keeps the order', () => {
    const l = line('templates.stylesBlocked', 'coupon');
    expect(writeOption(l, ['storeCard'], off)).toEqual(['storeCard', 'coupon']);
  });
});

describe('idempotent writes', () => {
  const all = line('connectors', '*');
  const shopify = line('connectors', 'shopify');

  it('returns the same value when the line already reads as chosen', () => {
    const a = ['shopify/orders'];
    expect(writeOption(all, a, off)).toBe(a);
    const b = ['*', 'shopify/a'];
    expect(writeOption(all, b, on)).toBe(b);
    expect(writeOption(shopify, b, off)).toBe(b);
    const c = ['shopify/b', 'shopify/a'];
    expect(writeOption(shopify, c, { state: 'limited', recipes: ['a', 'b'] })).toBe(c);
    const d = ['shopify'];
    expect(writeOption(shopify, d, on)).toBe(d);
    const e = ['stripe'];
    expect(writeOption(shopify, e, off)).toBe(e);
  });

  it('leaves a level alone when the choice does not change its state', () => {
    const secure = line('nfc', 'secure');
    expect(writeOption(secure, 'weird', off)).toBe('weird');
    expect(writeOption(secure, 'basic', off)).toBe('basic');
    expect(writeOption(secure, 'off', off)).toBe('off');
    expect(writeOption(secure, undefined, on)).toBe('secure');
    expect(writeOption(line('scanning.rules', 'basic'), 'inout', off)).toBe('inout');
  });
});

describe('list writes', () => {
  const shopify = line('connectors', 'shopify');

  it('replaces a type in place and appends new entries', () => {
    expect(
      writeOption(shopify, ['shopify/a', 'stripe', 'demo'], {
        state: 'limited',
        recipes: ['b'],
      }),
    ).toEqual(['shopify/b', 'stripe', 'demo']);
    expect(writeOption(shopify, ['stripe', 'shopify/a', 'demo'], on)).toEqual([
      'stripe',
      'shopify',
      'demo',
    ]);
    expect(writeOption(shopify, ['stripe'], on)).toEqual(['stripe', 'shopify']);
    expect(writeOption(shopify, ['shopify/a', 'stripe'], off)).toEqual(['stripe']);
  });

  it('trims recipes and drops empty and duplicate ones', () => {
    expect(writeOption(shopify, [], { state: 'limited', recipes: [' a ', '', 'a', ' b'] })).toEqual(
      ['shopify/a', 'shopify/b'],
    );
  });

  it('a limited choice with no recipes is off', () => {
    expect(
      writeOption(shopify, ['shopify/a', 'stripe'], { state: 'limited', recipes: [' '] }),
    ).toEqual(['stripe']);
    const v = ['stripe'];
    expect(writeOption(shopify, v, { state: 'limited', recipes: [] })).toBe(v);
  });

  it('compares lists without order', () => {
    expect(sameValue(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameValue(['a'], ['a', 'b'])).toBe(false);
    expect(sameValue('basic', 'basic')).toBe(true);
    expect(sameValue(undefined, [])).toBe(false);
  });
});

describe('parseRecipes', () => {
  it('trims, drops empty entries and duplicates', () => {
    expect(parseRecipes(' orders, refunds,,orders\n returns ')).toEqual([
      'orders',
      'refunds',
      'returns',
    ]);
    expect(parseRecipes('  , ')).toEqual([]);
  });
});

describe('optionSummary', () => {
  it('names the options that are on', () => {
    expect(optionSummary('scanning.rules', 'inout')).toBe('Check-in, Check-out');
    expect(optionSummary('nfc', 'off')).toBe('None');
    expect(optionSummary('connectors', ['*'])).toBe('All connectors');
    expect(optionSummary('connectors', ['csv-url'])).not.toMatch(/csv-url/);
    expect(optionSummary('connectors', [])).toBe('None');
  });
  it('lists every allowed pass style, Poster passes included', () => {
    expect(optionSummary('templates.stylesBlocked', ['coupon'])).toContain('Poster passes');
    expect(optionSummary('templates.stylesBlocked', ['coupon'])).not.toContain('Coupons');
  });
  it('is undefined for other features', () => {
    expect(optionSummary('print', 1)).toBeUndefined();
  });
});
