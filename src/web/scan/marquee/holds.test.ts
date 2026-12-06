import { describe, expect, it } from 'vitest';
import { CUSTOMER_HOLD_MS } from './holds.ts';

describe('customer holds', () => {
  it('holds each row kind, long enough to read and short for a check-in', () => {
    expect(CUSTOMER_HOLD_MS).toEqual({
      ok: 4_000,
      heads_up: 6_000,
      refused: 6_000,
      ready: 60_000,
      undo: 2_400,
    });
  });
});
