import { describe, expect, expectTypeOf, it } from 'vitest';
import { CATALOG_V1 as catalog } from '../../catalog/v1.ts';
import type { StatementLineKind } from '../../contracts/billing-statements.ts';
import { rateMonth } from './rate-month.ts';
import { rateStatement } from './rate-statement.ts';
import type { RateInput, RateLine } from './types.ts';

const usage = (live: number, issued = 0, emails = 0) => ({
  live_passes: live,
  passes_issued: issued,
  emails,
});
const base = (x: Partial<RateInput> = {}): RateInput => ({
  catalog,
  plan: 'starter',
  interval: 'month',
  days: 31,
  usage: usage(0),
  ...x,
});
const kinds = (lines: { kind: string; amountMinor: number }[]) =>
  lines.map((l) => [l.kind, l.amountMinor]);

describe('rateStatement: monthly', () => {
  it('bills M arrears and M+1 advance together', () => {
    const r = rateStatement(
      base({ usage: usage(3000, 6000, 4000) }),
      base({ days: 30, addons: [{ id: 'desk-approvals', quantity: 1 }] }),
    );
    expect(r.lines.map((l) => [l.kind, l.timing])).toEqual([
      ['extra', 'arrears'],
      ['extra', 'arrears'],
      ['plan', 'advance'],
      ['addon', 'advance'],
    ]);
    expect(r.total).toBe(r.lines.reduce((s, l) => s + l.amountMinor, 0));
    expect(r.subtotalMinor).toBe(r.total);
    expect(r.creditsMinor).toBe(0);
  });

  it('adds up to the month rated alone plus the next month advance fees', () => {
    const closing = base({ usage: usage(3000, 6000, 4000) });
    const opening = base({ days: 30 });
    const month = rateMonth(closing);
    const adv = rateMonth(opening).lines.filter((l) => l.timing === 'advance');
    const arr = month.lines.filter((l) => l.timing === 'arrears');
    const r = rateStatement(closing, opening);
    expect(kinds(r.lines)).toEqual(kinds([...arr, ...adv]));
  });

  it('keeps the opening usage out of the statement', () => {
    const r = rateStatement(base(), base({ usage: usage(9000, 9000, 9000) }));
    expect(kinds(r.lines)).toEqual([['plan', 3900]]);
  });

  it('adds an adjustment as an arrears line with its source', () => {
    const r = rateStatement(base(), base(), [
      { amountMinor: 250, meter: 'emails', sourceId: 's1', sourceRevision: 2 },
    ]);
    expect(r.lines.at(-1)).toEqual({
      kind: 'adjustment',
      timing: 'arrears',
      amountMinor: 250,
      meter: 'emails',
      sourceId: 's1',
      sourceRevision: 2,
    });
    expect(r.total).toBe(3900 + 250);
  });
});

describe('rateStatement: annual', () => {
  const yearly = (x: Partial<RateInput>) => base({ plan: 'standard', interval: 'year', ...x });

  it('bills the annual price on the statement before the term starts', () => {
    const r = rateStatement(
      base({ plan: 'standard', usage: usage(0) }),
      yearly({ term: { starts: true, days: 365, daysLeft: 365 } }),
    );
    expect(kinds(r.lines)).toEqual([['plan', 149000]]);
  });

  it('bills only extras mid-term', () => {
    const term = { starts: false, days: 365, daysLeft: 200 };
    const r = rateStatement(yearly({ term, usage: usage(7600) }), yearly({ term }));
    expect(kinds(r.lines)).toEqual([['extra', 150]]);
  });
});

describe('rateStatement: credits', () => {
  const credits = [
    { id: 'a', amountMinor: 3000, createdAt: 0, expiresAt: null },
    { id: 'b', amountMinor: 1000, createdAt: 1, expiresAt: null },
  ];

  it('applies once over arrears plus advance, oldest first', () => {
    const r = rateStatement(
      base({ usage: usage(3000, 6000, 4000), credits, at: 10 }),
      base({ days: 30 }),
    );
    const credit = r.lines.filter((l: { kind: string }) => l.kind === 'credit');
    expect(kinds(credit)).toEqual([
      ['credit', -3000],
      ['credit', -1000],
    ]);
    expect(r.creditsMinor).toBe(-4000);
    expect(r.subtotalMinor).toBe(6900 + 1000 + 3900);
    expect(r.total).toBe(r.subtotalMinor - 4000);
  });

  it('never goes below zero, and carries nothing when credits are the only excess', () => {
    const big = [{ id: 'a', amountMinor: 999999, createdAt: 0, expiresAt: null }];
    const r = rateStatement(base({ credits: big, at: 10 }), base());
    expect(r.total).toBe(0);
    expect(r.evidence.creditsLeft).toEqual([{ id: 'a', amountMinor: 999999 - 3900 }]);
  });

  it('carries a negative adjustment total as a credit_carry line', () => {
    const r = rateStatement(base({ plan: 'trial' }), base({ plan: 'trial' }), [
      { amountMinor: -500, sourceId: 's1', sourceRevision: 1 },
    ]);
    expect(r.total).toBe(0);
    expect(r.lines.at(-1)).toMatchObject({ kind: 'credit_carry', amountMinor: 500 });
  });
});

describe('rateStatement: opening', () => {
  it.each([
    ['changes', { changes: [{ kind: 'upgrade', to: 'standard', day: 3 }] }],
    ['event passes', { eventPasses: [{ size: 'small', attendees: 10 }] }],
    ['credits', { credits: [{ id: 'a', amountMinor: 1, createdAt: 0, expiresAt: null }] }],
    ['a mid-period add-on', { addons: [{ id: 'desk-approvals', quantity: 1, fromDay: 3 }] }],
  ] as const)('refuses %s', (_n, x) => {
    expect(() => rateStatement(base(), base(x as unknown as Partial<RateInput>))).toThrow(
      RangeError,
    );
  });

  it('refuses a fractional adjustment', () => {
    expect(() =>
      rateStatement(base(), base(), [{ amountMinor: 1.5, sourceId: 's', sourceRevision: 1 }]),
    ).toThrow(RangeError);
  });
});

describe('statement line kinds', () => {
  it('the contract kinds are the rater kinds plus adjustment', () => {
    expectTypeOf<StatementLineKind>().toEqualTypeOf<RateLine['kind'] | 'adjustment'>();
  });
});
