import { describe, expect, it } from 'vitest';
import { CloseBillingResultSchema, PlanChangePreviewSchema } from './billing-plan-change.ts';

const line = (kind: string) => ({ kind, amountMinor: 100 });

describe('the plan-change and close line kinds', () => {
  it('lists no adjustment on a preview, which never emits one', () => {
    const shape = PlanChangePreviewSchema.shape.lines.element.shape.kind;
    expect(shape.safeParse('adjustment').success).toBe(false);
    expect(shape.safeParse('proration').success).toBe(true);
  });

  it('lists an adjustment on the final the close returns', () => {
    const parse = (kind: string) =>
      CloseBillingResultSchema.safeParse({
        closedAt: 1,
        finalStatement: { lines: [line(kind)], totalMinor: 100, period: '2030-06' },
      });
    expect(parse('adjustment').success).toBe(true);
    expect(parse('nonsense').success).toBe(false);
  });
});
