import { describe, expect, it } from 'vitest';
import { UNVOID_REFUSED, UNVOID_SKIPPED, unvoidSummary } from './unvoid-copy.ts';

describe('unvoidSummary', () => {
  it('counts done passes', () => {
    expect(unvoidSummary(1, [])).toBe('1 pass unvoided');
    expect(unvoidSummary(3, [])).toBe('3 passes unvoided');
  });

  it.each(Object.entries(UNVOID_SKIPPED))('says why for %s', (code, sentence) => {
    expect(unvoidSummary(2, [{ code }, { code }])).toBe(
      `2 passes unvoided, 2 skipped. ${sentence}`,
    );
  });

  it('joins distinct codes once and ignores unknown ones', () => {
    expect(
      unvoidSummary(0, [
        { code: 'PASS_REMOVED' },
        { code: 'NOT_VOIDED' },
        { code: 'PASS_REMOVED' },
        { code: 'X' },
      ]),
    ).toBe(
      `0 passes unvoided, 4 skipped. ${UNVOID_SKIPPED.PASS_REMOVED} ${UNVOID_SKIPPED.NOT_VOIDED}`,
    );
  });

  it('has one sentence for a request the server refused whole', () => {
    expect(UNVOID_REFUSED.VOIDED_BY_NEEDS_CONNECTION).toBe(
      'Voided by needs a connection. Filter by one connection and try again.',
    );
  });
});
