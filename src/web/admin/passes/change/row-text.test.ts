import { describe, expect, it } from 'vitest';
import type { FieldDef } from '../schema-form/index.ts';
import { newRow } from './model.ts';
import { rowLine, valueText } from './row-text.ts';

const ZONE = 'America/Los_Angeles';
const def = (over: Partial<FieldDef>) => ({ key: 'k', label: 'K', ...over }) as FieldDef;

describe('valueText', () => {
  it('reads yes and no, option labels and org-zone dates', () => {
    expect(valueText(def({ widget: 'boolean' }), true, ZONE)).toBe('Yes');
    expect(valueText(def({ widget: 'boolean' }), false, ZONE)).toBe('No');
    expect(valueText(def({ options: [{ value: 'pro', label: 'Pro plan' }] }), 'pro', ZONE)).toBe(
      'Pro plan',
    );
    expect(valueText(def({ widget: 'datetime' }), '2026-12-05T02:30:00.000Z', ZONE)).toBe(
      'Dec 4, 2026, 6:30 PM',
    );
  });
});

describe('rowLine', () => {
  it('names the op with the formatted value', () => {
    const row = { ...newRow('k', 'r'), op: 'set' as const, value: true };
    expect(rowLine(row, def({ widget: 'boolean' }), ZONE)).toBe('set to Yes');
  });
});
