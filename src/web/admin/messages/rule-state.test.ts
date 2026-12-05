import { describe, expect, it } from 'vitest';
import type { FieldDef } from '../passes/schema-form/index.ts';
import {
  bodyOf,
  emptyClause,
  INITIAL_RULE,
  messageSummary,
  passesSummary,
  type RuleState,
  triggerOf,
} from './rule-state.ts';

const field = (key: string, widget: FieldDef['widget']) => ({ key, widget }) as FieldDef;
const fields = new Map([
  ['expiry', field('expiry', 'date')],
  ['tier', field('tier', 'select')],
  ['visits', field('visits', 'number')],
]);
const ready: RuleState = {
  ...INITIAL_RULE,
  name: 'Renewal',
  templateIds: ['t1'],
  anchor: 'expiry',
  message: 'Your card ends soon.',
  timeZone: 'Europe/London',
};

describe('bodyOf', () => {
  it('builds a body for a complete rule', () => {
    const { body, errors } = bodyOf('o1', ready, fields);
    expect(errors).toEqual({});
    expect(body).toMatchObject({
      orgId: 'o1',
      anchor: { kind: 'input', input: 'expiry' },
      offset: { amount: 7, unit: 'day', when: 'before' },
      clearAfter: 7 * 86_400_000,
    });
    expect(body?.match).toBeUndefined();
  });

  it('names what is missing', () => {
    const { body, errors } = bodyOf('o1', { ...INITIAL_RULE }, fields);
    expect(body).toBeUndefined();
    expect(Object.keys(errors).sort()).toEqual(['anchor', 'message', 'name', 'templates']);
  });

  it('turns conditions into clauses by input kind', () => {
    const { body } = bodyOf(
      'o1',
      {
        ...ready,
        match: [
          { ...emptyClause('tier'), values: ['gold'] },
          { ...emptyClause('visits'), min: '3' },
          { ...emptyClause('expiry'), to: '2027-01-31' },
        ],
      },
      fields,
    );
    expect(body?.match).toEqual([
      { input: 'tier', values: ['gold'] },
      { input: 'visits', min: 3 },
      { input: 'expiry', to: '2027-01-31', timeZone: 'Europe/London' },
    ]);
  });

  it('refuses an unfinished condition', () => {
    const { body, errors } = bodyOf('o1', { ...ready, match: [emptyClause('tier')] }, fields);
    expect(body).toBeUndefined();
    expect(errors.match).toBe('Finish or remove the condition.');
  });

  it('uses the shared rule checks', () => {
    const { errors } = bodyOf('o1', { ...ready, sendAt: '06:00' }, fields);
    expect(errors.sendAt).toBe('Pick a time between 08:00 and 20:30.');
    const last = bodyOf('o1', { ...ready, anchor: 'lastScan', when: 'before' }, fields);
    expect(last.errors.offset).toBe('Count days after the last scan.');
  });
});

describe('rail summaries', () => {
  it('lists template names, or nothing', () => {
    expect(passesSummary(['Copper card', 'Gold card'])).toBe('Copper card, Gold card');
    expect(passesSummary([])).toBeUndefined();
  });

  it('cuts the message at 40 characters', () => {
    expect(messageSummary('  ')).toBeUndefined();
    expect(messageSummary('Short.')).toBe('Short.');
    const long = 'Your card ends in seven days, so renew it at the desk.';
    expect(messageSummary(long)).toBe('Your card ends in seven days, so renew i…');
  });

  it('reads the trigger from the anchor and direction', () => {
    expect(triggerOf({ anchor: 'expiry', when: 'before' })).toBe('before');
    expect(triggerOf({ anchor: 'expiry', when: 'after' })).toBe('after');
    expect(triggerOf({ anchor: 'lastScan', when: 'after' })).toBe('lastScan');
  });
});
