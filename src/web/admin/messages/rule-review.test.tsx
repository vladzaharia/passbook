import { describe, expect, it } from 'vitest';
import { consequencesOf } from './rule-review.tsx';
import { INITIAL_RULE, type RuleState } from './rule-state.ts';

const state: RuleState = { ...INITIAL_RULE, timeZone: 'Europe/London', sendAt: '09:30' };
const due = (days: { date: string; count: number }[], total: number, atLimit = 0) => ({
  data: { days, total, atLimit },
  blocked: false,
  loading: false,
});
const texts = (lines: ReturnType<typeof consequencesOf>) => lines.map((l) => l.text);

describe('consequencesOf', () => {
  it("uses today's count at the send time, not the 14-day total", () => {
    const lines = consequencesOf(
      state,
      due(
        [
          { date: '2026-12-03', count: 2 },
          { date: '2026-12-05', count: 3 },
        ],
        5,
        1,
      ),
      false,
    );
    expect(texts(lines)).toEqual([
      '2 holders get it today at 09:30; the rest as they become due.',
      "1 holder may wait: today's limit is reached.",
      expect.stringMatching(/^It checks daily at 09:30 London/),
    ]);
  });

  it('says it as they become due before the count loads', () => {
    const lines = consequencesOf(state, { data: undefined, blocked: true, loading: false }, false);
    expect(texts(lines)[0]).toBe('Holders get it as they become due.');
  });

  it('says nothing about today in an edit', () => {
    const lines = consequencesOf(state, due([{ date: '2026-12-03', count: 2 }], 2, 1), true);
    expect(texts(lines)).toEqual([expect.stringMatching(/^It checks daily at 09:30 London/)]);
  });
});
