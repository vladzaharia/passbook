import { describe, expect, it } from 'vitest';
import { PASS_STYLES } from '@/passkit/types.ts';
import { CONNECTOR_NAME } from '@/shared/copy/connectors.ts';
import {
  changedOptions,
  optionRows,
  optionSummary,
  rawChange,
  sameOptionValue,
} from './entitlement-options-display.ts';

const TYPES = Object.keys(CONNECTOR_NAME);

describe('optionRows', () => {
  const ids = (key: string, value: Parameters<typeof optionRows>[1]) =>
    optionRows(key, value)?.map((r) => `${r.line.label}=${r.read.state}`);

  it('reads every option of a split feature, the base line on', () => {
    expect(ids('nfc', 'basic')).toEqual(['Basic NFC tags=on', 'Secure NFC tags=off']);
    expect(ids('scanning.rules', 'inout')).toEqual([
      'Check-in=on',
      'Check-out=on',
      'Hard limits=off',
    ]);
    expect(ids('api.keys', 3)).toBeUndefined();
  });

  it('shows All connectors alone when it is on, else the types without it', () => {
    expect(ids('connectors', ['*'])).toEqual(['All connectors=on']);
    const some = optionRows('connectors', ['demo', 'csv-url/sheet']);
    expect(some?.some((r) => r.line.connector === '*')).toBe(false);
    expect(some?.length).toBe(TYPES.length);
    expect(some?.find((r) => r.line.connector === 'csv-url')?.read).toEqual({
      state: 'limited',
      recipes: ['sheet'],
      type: 'csv-url',
    });
  });
});

describe('changedOptions', () => {
  it('names each option whose state changed, with its words', () => {
    expect(changedOptions('nfc', 'basic', 'secure')).toMatchObject([
      { line: { label: 'Secure NFC tags' }, from: 'Off', to: 'On' },
    ]);
    expect(changedOptions('templates.stylesBlocked', [], ['coupon'])).toMatchObject([
      { line: { label: 'Coupons' }, from: 'On', to: 'Off' },
    ]);
    expect(changedOptions('connectors', ['demo'], ['demo/x'])).toMatchObject([
      { from: 'On', to: 'Limited: x' },
    ]);
  });

  it('is empty when no option changed or the feature is not split', () => {
    expect(changedOptions('nfc', 'basic', 'basic')).toEqual([]);
    expect(changedOptions('connectors', ['demo'], ['demo', 'mystery'])).toEqual([]);
    expect(changedOptions('api.keys', 1, 2)).toEqual([]);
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
  it('reads All when nothing is blocked, None when everything is, else the allowed', () => {
    expect(optionSummary('templates.stylesBlocked', [])).toBe('All');
    expect(optionSummary('templates.stylesBlocked', undefined)).toBe('All');
    expect(optionSummary('templates.stylesBlocked', ['*'])).toBe('None');
    expect(optionSummary('templates.stylesBlocked', [...PASS_STYLES])).toBe('None');
    expect(optionSummary('templates.stylesBlocked', ['coupon'])).not.toContain('Coupons');
  });
  it('names recipes, keeping ids it has no name for', () => {
    expect(optionSummary('connectors', ['shopify/webhook', 'stripe/mystery'])).toBe(
      'Shopify (Webhook), Stripe (mystery)',
    );
  });
  it('is undefined for other features', () => {
    expect(optionSummary('print', 1)).toBeUndefined();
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
});
