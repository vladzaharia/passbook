import { describe, expect, it, vi } from 'vitest';
import { grant } from './authority.ts';
import { AuthorityError } from './authority-error.ts';
import { buildInsertJoined } from './authority-joined.ts';
import { setupGrant } from './authority-test-fixtures.ts';

vi.mock('./authority-restricted.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./authority-restricted.ts')>()),
  upsertColumnRefusal: (table: string, _purpose: string, o: { update?: readonly string[] }) =>
    o.update?.includes('template_id') ? `${table}.template_id is restricted.` : null,
  assertUpsertColumns: (table: string, _purpose: string, o: { update?: readonly string[] }) => {
    if (o.update?.includes('template_id'))
      throw new AuthorityError('GRANT_SCOPE_OVERRIDE', `${table}.template_id is restricted.`);
  },
}));
vi.mock('./authority-tables.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./authority-tables.ts')>();
  return {
    ...real,
    restrictedWriteRefusal: (table: string, purpose: string, op: 'insert' | 'change') =>
      op === 'change' && purpose === 'org_mode.scan.update'
        ? `${table} is insert-only.`
        : real.restrictedWriteRefusal(table, purpose, op),
  };
});

const code = (fn: () => unknown): string | null => {
  try {
    fn();
  } catch (e) {
    return (e as AuthorityError).code;
  }
  return null;
};

describe('insertJoined raise is checked as a change', () => {
  it('refuses a restricted column in its update half', async () => {
    const { s, route, member } = await setupGrant('raise-restricted');
    const g = grant(route, { purpose: 'org_mode.scan.update', principal: member() });
    expect(
      code(() =>
        g.insertJoined('scan_event_templates', {
          parents: { event_id: s.event.id },
          columns: ['template_id'],
          values: [s.template.resolved.id],
          raise: { key: ['x'], update: ['template_id'], raise: 'template_id' },
        }),
      ),
    ).toBe('GRANT_SCOPE_OVERRIDE');
  });

  it('refuses a raise under an insert-only purpose, and still lets a plain insert through', async () => {
    const { s, route, member } = await setupGrant('raise-insert-only');
    const g = grant(route, { purpose: 'org_mode.scan.update', principal: member() });
    const base = {
      parents: { event_id: s.event.id },
      columns: ['template_id', 'note'],
      values: [s.template.resolved.id, 1],
    };
    const raised = () =>
      g.insertJoined('scan_event_templates', {
        ...base,
        raise: { key: ['template_id'], update: ['note'], raise: 'note' },
      });
    expect(raised).toThrow(/insert-only/);
    expect(code(() => g.insertJoined('scan_event_templates', base))).toBeNull();
  });

  it('marks the statement refused for a limited key that would re-point a reference column', () => {
    const o = {
      parents: { event_id: 'e' },
      columns: ['event_seq'],
      values: [1],
      raise: { key: ['k'], update: ['event_seq'], raise: 'event_seq' },
    };
    const scope = { orgId: 'o', mode: 'live' } as never;
    expect(buildInsertJoined('g', scope, 'scan_event_templates', o, undefined, true)).toMatchObject(
      { limitRefused: true },
    );
    expect(
      buildInsertJoined('g', scope, 'scan_event_templates', o, undefined, false).limitRefused,
    ).toBeUndefined();
  });
});
