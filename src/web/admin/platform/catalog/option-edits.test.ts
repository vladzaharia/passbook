import { describe, expect, it } from 'vitest';
import { optionLines, writeOption } from '@/shared/entitlement-options.ts';
import { NO_EDITS, placeViolations, revertOption, reviewItems, setEdit } from './draft-edits.ts';
import { BASE_VALUES, draftOf } from './fixtures.ts';
import { buildMatrix } from './matrix-model.ts';

const line = (key: string, id: string) =>
  optionLines(key)?.find((l) => l.id === `${key}#${id}`) ?? expect.fail(`no line ${id}`);
const values = {
  ...BASE_VALUES,
  trial: { ...BASE_VALUES.trial, nfc: 'off', connectors: ['demo'] },
  starter: { ...BASE_VALUES.starter, nfc: 'basic', connectors: ['demo', 'shopify/a'] },
};
const draft = draftOf(values);
const stored = ['demo', 'shopify/a'];

describe('option edits', () => {
  it('an edit equal to the stored value in another order is no edit', () => {
    expect(setEdit(NO_EDITS, 'starter', 'connectors', ['shopify/a', 'demo'], stored)).toEqual({});
    const m = buildMatrix({
      draft,
      base: draft,
      edits: { starter: { connectors: ['shopify/a', 'demo'] } },
    });
    expect(reviewItems(m)).toEqual([]);
    expect(m.areas.flatMap((a) => a.rows).flatMap((r) => r.cells.filter((c) => c.pending))).toEqual(
      [],
    );
  });

  it('two option edits on one key and plan compose and review as one item', () => {
    const first = writeOption(line('connectors', 'stripe'), stored, { state: 'on' });
    const second = writeOption(line('connectors', 'shopify'), first, {
      state: 'limited',
      recipes: ['b'],
    });
    let e = setEdit(NO_EDITS, 'starter', 'connectors', first, stored);
    e = setEdit(e, 'starter', 'connectors', second, stored);
    expect(e).toEqual({ starter: { connectors: ['demo', 'shopify/b', 'stripe'] } });
    const items = reviewItems(buildMatrix({ draft, base: draft, edits: e }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ plan: 'starter', key: 'connectors' });
  });

  it('reverts one line and keeps the other edits on the key', () => {
    const next = writeOption(
      line('connectors', 'stripe'),
      writeOption(line('connectors', 'shopify'), stored, { state: 'off' }),
      { state: 'on' },
    );
    const e = setEdit(NO_EDITS, 'starter', 'connectors', next, stored);
    const cell = { value: next, stored };
    const one = revertOption(e, 'starter', line('connectors', 'stripe'), cell);
    expect(one).toEqual({ starter: { connectors: ['demo'] } });
    const none = revertOption(one, 'starter', line('connectors', 'shopify'), {
      value: ['demo'],
      stored,
    });
    expect(none).toEqual({});
  });

  it('places a plan-order violation made through an option line on that plan and key', () => {
    const edited = writeOption(line('nfc', 'secure'), 'off', { state: 'on' });
    const m = buildMatrix({ draft, base: draft, edits: { trial: { nfc: edited } } });
    const placed = placeViolations(
      [
        {
          rule: 'features-add-up',
          severity: 'error',
          message: 'NFC tags: starter gives less than trial',
        },
      ],
      m,
    );
    expect(placed.unplaced).toEqual([]);
    expect(placed.cells.get('starter\u0000nfc')).toHaveLength(1);
  });
});
