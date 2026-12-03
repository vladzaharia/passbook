import { describe, expect, it } from 'vitest';
import { CONNECTOR_NAME } from '@/shared/copy/connectors.ts';
import {
  changedOptions,
  type OptionLine,
  optionLines,
  optionRows,
  optionText,
  readOption,
  writeOption,
} from './entitlement-options.ts';

const line = (key: string, id: string): OptionLine =>
  optionLines(key)?.find((l) => l.id === `${key}#${id}`) ?? expect.fail(`no line ${id}`);
const on = { state: 'on' as const };
const off = { state: 'off' as const };
const TYPES = Object.keys(CONNECTOR_NAME);

describe('which features split', () => {
  it('lists the options in order and leaves other features alone', () => {
    expect(optionLines('nfc')?.map((l) => l.label)).toEqual(['Basic NFC tags', 'Secure NFC tags']);
    expect(optionLines('scanning.rules')?.map((l) => l.label)).toEqual([
      'Check-in',
      'Check-out',
      'Hard limits',
    ]);
    expect(optionLines('api')?.map((l) => l.label)).toEqual(['API read', 'API write']);
    expect(optionLines('templates.stylesBlocked')).toHaveLength(6);
    expect(optionLines('connectors')?.[0]?.label).toBe('All connectors');
    expect(optionLines('connectors')?.[1]?.label).toBe('Cal.com');
    for (const k of ['brand.mark', 'api.rateTier', 'api.orgRate', 'templates', 'print'])
      expect(optionLines(k)).toBeUndefined();
  });
});

describe('level options', () => {
  const nfc = (id: string) => line('nfc', id);

  it('reads each option from the level', () => {
    const read = (v: string, id: string) => readOption(nfc(id), v).state;
    expect(['off', 'basic', 'secure'].map((v) => read(v, 'basic'))).toEqual(['off', 'on', 'on']);
    expect(['off', 'basic', 'secure'].map((v) => read(v, 'secure'))).toEqual(['off', 'off', 'on']);
    expect(readOption(nfc('basic'), undefined).state).toBe('off');
  });

  it('turning on sets at least that level, never lowers', () => {
    expect(writeOption(nfc('basic'), 'off', on)).toBe('basic');
    expect(writeOption(nfc('secure'), 'off', on)).toBe('secure');
    expect(writeOption(nfc('secure'), 'basic', on)).toBe('secure');
    expect(writeOption(nfc('basic'), 'secure', on)).toBe('secure');
  });

  it('turning off sets the level just below, and turns the higher ones off', () => {
    expect(writeOption(nfc('secure'), 'secure', off)).toBe('basic');
    expect(writeOption(nfc('basic'), 'secure', off)).toBe('off');
    expect(writeOption(nfc('basic'), 'basic', off)).toBe('off');
    expect(writeOption(nfc('secure'), 'basic', off)).toBe('basic');
  });

  it('covers every transition of a three level feature, base locked', () => {
    const rules = (id: string) => line('scanning.rules', id);
    expect(readOption(rules('basic'), 'basic')).toMatchObject({ state: 'on', locked: 'base' });
    expect(readOption(rules('inout'), 'basic').state).toBe('off');
    expect(readOption(rules('inout'), 'capacity').state).toBe('on');
    expect(writeOption(rules('capacity'), 'basic', on)).toBe('capacity');
    expect(writeOption(rules('inout'), 'capacity', off)).toBe('basic');
    expect(writeOption(rules('capacity'), 'capacity', off)).toBe('inout');
    expect(writeOption(rules('inout'), 'inout', off)).toBe('basic');
  });

  it('splits api into read and write', () => {
    expect(writeOption(line('api', 'full'), 'off', on)).toBe('full');
    expect(writeOption(line('api', 'full'), 'full', off)).toBe('read');
    expect(writeOption(line('api', 'read'), 'full', off)).toBe('off');
  });
});

describe('block-list options', () => {
  const style = (s: string) => line('templates.stylesBlocked', s);

  it('is on unless blocked, and off for every style under *', () => {
    expect(readOption(style('coupon'), ['boardingPass']).state).toBe('on');
    expect(readOption(style('boardingPass'), ['boardingPass']).state).toBe('off');
    expect(readOption(style('coupon'), ['*']).state).toBe('off');
    expect(readOption(style('coupon'), []).state).toBe('on');
  });

  it('blocks and unblocks one style', () => {
    expect(writeOption(style('coupon'), ['boardingPass'], off)).toEqual(['boardingPass', 'coupon']);
    expect(writeOption(style('boardingPass'), ['boardingPass', 'coupon'], on)).toEqual(['coupon']);
    expect(writeOption(style('coupon'), ['coupon'], off)).toEqual(['coupon']);
  });

  it('turning one on from * writes the others', () => {
    expect(writeOption(style('coupon'), ['*'], on)).toEqual([
      'generic',
      'posterGeneric',
      'storeCard',
      'eventTicket',
      'boardingPass',
    ]);
  });
});

describe('allow-list options', () => {
  const all = line('connectors', '*');
  const shopify = line('connectors', 'shopify');
  const stripe = line('connectors', 'stripe');

  it('reads All connectors from *', () => {
    expect(readOption(all, ['*']).state).toBe('on');
    expect(readOption(all, ['shopify']).state).toBe('off');
  });

  it('reads a type as on, limited with recipes, off, or locked under *', () => {
    expect(readOption(shopify, ['shopify']).state).toBe('on');
    expect(readOption(stripe, ['stripe/*']).state).toBe('on');
    expect(readOption(shopify, ['shopify/webhook'])).toMatchObject({
      state: 'limited',
      recipes: ['webhook'],
    });
    expect(readOption(shopify, ['stripe']).state).toBe('off');
    expect(readOption(shopify, ['*'])).toMatchObject({ state: 'on', locked: 'all' });
    expect(optionText(readOption(shopify, ['shopify/a', 'shopify/b']))).toBe('Limited: a, b');
  });

  it('sets a type on, off and limited, keeping the rest', () => {
    expect(writeOption(shopify, ['demo'], on)).toEqual(['demo', 'shopify']);
    expect(writeOption(shopify, ['shopify/webhook', 'demo'], on)).toEqual(['shopify', 'demo']);
    expect(writeOption(stripe, ['stripe/*', 'demo'], on)).toEqual(['stripe/*', 'demo']);
    expect(writeOption(stripe, ['stripe/*', 'demo'], off)).toEqual(['demo']);
    expect(
      writeOption(shopify, ['shopify', 'demo'], { state: 'limited', recipes: ['webhook'] }),
    ).toEqual(['shopify/webhook', 'demo']);
  });

  it('leaves a locked type alone', () => {
    expect(writeOption(shopify, ['*'], off)).toEqual(['*']);
  });

  it('turning All connectors on drops the types it covers, and off writes every type', () => {
    expect(writeOption(all, ['demo', 'future-thing/x'], on)).toEqual(['*', 'future-thing/x']);
    const expanded = writeOption(all, ['*', 'future-thing/x'], off);
    expect(expanded).toEqual(['future-thing/x', ...TYPES]);
    expect(readOption(all, expanded).state).toBe('off');
    expect(readOption(shopify, expanded).state).toBe('on');
  });

  it('keeps entries of types this build does not know on every edit', () => {
    const v = ['mystery', 'mystery/x', 'demo'];
    expect(writeOption(shopify, v, on)).toEqual(['mystery', 'mystery/x', 'demo', 'shopify']);
    expect(writeOption(line('connectors', 'demo'), v, off)).toEqual(['mystery', 'mystery/x']);
  });
});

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
