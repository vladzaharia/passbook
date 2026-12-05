import { describe, expect, it } from 'vitest';
import { STATEMENT_STEPS } from './demo-statements.ts';

describe('demo statements', () => {
  it('leaves one rated, one invoiced and one paid statement, each in its own org with its own number', () => {
    const steps = STATEMENT_STEPS({ northwind: 'n', harbor: 'h', henrys: 'x' });
    expect(steps.map((s) => s.to).sort()).toEqual(['invoiced', 'paid', 'rated']);
    expect(new Set(steps.map((s) => s.orgId)).size).toBe(3);
    expect(new Set(steps.map((s) => s.invoice)).size).toBe(3);
  });
});
