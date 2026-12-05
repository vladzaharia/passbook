import { describe, expect, it } from 'vitest';
import { keepForm, matchCurrent, orderStack, stepIndex } from './accepted-model.ts';
import { previewPass } from './preview-data.ts';

const at = (id: string, name: string) =>
  previewPass(
    { id, name },
    { name: 'Gym', color: '#1e3c78' },
    new Date('2026-12-05T12:00:00Z'),
    'UTC',
  );
const passes = [at('a', 'Day pass'), at('b', 'Member'), at('c', 'Guest')];

describe('the accepted stack model', () => {
  it('matches the record template by id, then by name ignoring case', () => {
    expect(matchCurrent(passes, { id: 'b', name: 'x' })).toBe('b');
    expect(matchCurrent(passes, { name: ' guest ' })).toBe('c');
    expect(matchCurrent(passes, { id: 'z', name: 'Nope' })).toBeNull();
    // An id that is not in the stack never falls back to a name that happens to match.
    expect(matchCurrent(passes, { id: 'z', name: 'Guest' })).toBeNull();
    expect(matchCurrent(passes, null)).toBeNull();
  });

  it('lifts This pass to the front and keeps the rest in order', () => {
    expect(orderStack(passes, 'c').map((p) => p.id)).toEqual(['c', 'a', 'b']);
    expect(orderStack(passes, null).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });

  it('steps round the ends', () => {
    expect(stepIndex(0, 3, -1)).toBe(2);
    expect(stepIndex(2, 3, 1)).toBe(0);
    expect(stepIndex(0, 0, 1)).toBe(0);
  });

  it('keeps the form when the next pass has it, else its first', () => {
    expect(keepForm(passes[0], 'email')).toBe('email');
    expect(keepForm(passes[0], 'card')).toBe('wallet');
  });

  it('draws the three forms a scanner can know, in the org colour', () => {
    expect(passes[0]?.forms).toEqual(['wallet', 'email', 'page']);
    expect(passes[0]?.data.passJson.backgroundColor).toBe('rgb(30, 60, 120)');
    expect(passes[0]?.data.card).toBeUndefined();
  });
});
