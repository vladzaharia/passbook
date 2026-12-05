import { describe, expect, it } from 'vitest';
import { grant } from './authority.ts';
import type { AuthorityError } from './authority-error.ts';
import { setupGrant } from './authority-test-fixtures.ts';

const code = (fn: () => unknown): string | null => {
  try {
    fn();
  } catch (e) {
    return (e as AuthorityError).code;
  }
  return null;
};

describe('insertJoined raise', () => {
  it('refuses a raise that updates its key, a column it does not insert, or nothing', async () => {
    const { s, route, member } = await setupGrant('raise-bad');
    const g = grant(route, { purpose: 'org_mode.scan.update', principal: member() });
    const base = {
      parents: { event_id: s.event.id },
      columns: ['template_id'],
      values: [s.template.resolved.id],
    };
    const raise = (r: { key: string[]; update: string[]; raise: string }) =>
      code(() => g.insertJoined('scan_event_templates', { ...base, raise: r }));
    expect(raise({ key: ['template_id'], update: ['template_id'], raise: 'template_id' })).toBe(
      'GRANT_BAD_PURPOSE',
    );
    expect(raise({ key: ['template_id'], update: ['other'], raise: 'other' })).toBe(
      'GRANT_BAD_PURPOSE',
    );
    expect(raise({ key: ['template_id'], update: [], raise: 'template_id' })).toBe(
      'GRANT_BAD_PURPOSE',
    );
  });
});
