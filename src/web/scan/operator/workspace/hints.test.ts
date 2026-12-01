import { describe, expect, it } from 'vitest';
import { type HintFacts, hintsOf } from './hints.ts';

const facts = (over: Partial<HintFacts> = {}): HintFacts => ({
  zone: 'record',
  searching: false,
  record: true,
  undoable: true,
  views: 2,
  compact: true,
  front: 'record',
  ...over,
});
const labels = (f: HintFacts) => hintsOf(f).map((h) => h.label);

describe('compact hints', () => {
  it('shows at most three, and Esc says Back in the person', () => {
    const h = hintsOf(facts());
    expect(h.length).toBeLessThanOrEqual(3);
    expect(h.find((x) => x.keys === 'Esc')?.label).toBe('Back');
  });

  it('in the list, Esc is not offered where nothing closes', () => {
    const h = hintsOf(facts({ front: 'list' }));
    expect(h.map((x) => x.keys)).not.toContain('Esc');
    expect(h.length).toBeLessThanOrEqual(3);
  });

  it('search results name the pane: Results over a person, Person from an empty field', () => {
    expect(labels(facts({ zone: 'search', searching: true }))).toContain('Results');
    expect(labels(facts({ zone: 'search' }))).toContain('Person');
  });

  it('the wide tiers keep their longer set', () => {
    expect(hintsOf(facts({ compact: false })).length).toBeGreaterThan(3);
  });
});
