import { describe, expect, it } from 'vitest';
import { reviewConsequences } from './publish-steps.tsx';

const cell = (key: string, before: unknown, after: unknown) =>
  ({ path: `planValues.p1.${key}`, before, after }) as never;
const texts = (changes: never[], movePrices: 'none' | 'next_period', noticeDays: number | null) =>
  reviewConsequences(changes, { movePrices, noticeDays }).map((c) => String(c.text));

describe('reviewConsequences', () => {
  it('always says what current organizations and new sign-ups get', () => {
    expect(texts([], 'none', 30)).toEqual([
      'Organizations on these plans get the new limits now.',
      'New sign-ups and quotes use this version.',
      'Current subscriptions keep their prices.',
    ]);
  });

  it('does not promise that prices move', () => {
    expect(texts([], 'next_period', 30).join(' ')).not.toMatch(/prices move/i);
    expect(texts([], 'next_period', 30)).toContain(
      'Current subscriptions keep their prices until they change plan.',
    );
  });

  it('applies cuts now at 0 notice days', () => {
    const t = texts([cell('nfc.tags', 100, 50)] as never[], 'none', 0);
    expect(t).toContain('Lower limits apply now.');
  });

  it('waits the notice days, then the next period', () => {
    const t = texts([cell('nfc.tags', 100, 50)] as never[], 'none', 30);
    expect(t).toContain(
      "Lower limits wait 30 days, then start at each organization's next billing date (term end for annual).",
    );
    expect(texts([cell('nfc.tags', 100, 50)] as never[], 'none', 1)).toContain(
      "Lower limits wait 1 day, then start at each organization's next billing date (term end for annual).",
    );
  });

  it('names the term end for annual plans', () => {
    expect(texts([cell('nfc.tags', 100, 50)] as never[], 'none', 14)).toContain(
      "Lower limits wait 14 days, then start at each organization's next billing date (term end for annual).",
    );
  });

  it('gives a feature or level cut its own line', () => {
    const t = texts([cell('nfc', 'secure', 'basic')] as never[], 'none', 7);
    expect(t).toContain(
      "Removed features and lower levels wait 7 days, then start at each organization's next billing date (term end for annual).",
    );
    expect(t.some((x) => x.startsWith('Lower limits'))).toBe(false);
  });

  it('says a new cap applies now whatever the notice', () => {
    const t = texts([cell('nfc.tags', null, 50)] as never[], 'none', 30);
    expect(t.some((x) => x.endsWith('a new cap applies now.'))).toBe(true);
    expect(t.some((x) => x.startsWith('Lower limits'))).toBe(false);
  });

  it('says the whole publish waits when a gate is raised', () => {
    const impact = { version: 2, raises: 1, holdHours: 24, changes: [] };
    const t = reviewConsequences(
      [cell('nfc.tags', 100, 50)],
      { movePrices: 'none', noticeDays: 0 },
      impact,
    ).map((c) => String(c.text));
    expect(t[0]).toBe('The whole publish waits 24 h. An admin can cancel it.');
    expect(t).toContain('Lower limits apply when the publish runs.');
    expect(t.join(' ')).not.toMatch(/limits now/);
  });
});
