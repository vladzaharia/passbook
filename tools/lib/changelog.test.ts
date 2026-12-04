import { describe, expect, it } from 'vitest';
import {
  addMonths,
  branchSlug,
  changelogFailures,
  coveredOps,
  type Fragment,
  fragmentDateFailures,
  fragmentName,
  laDate,
  ownFragmentFile,
  type Pending,
  planFragment,
  sessionOnly,
  type Versions,
  versionFailures,
} from './changelog.ts';
import { type Change, changes, type Doc } from './openapi-diff.ts';

const op = (props: object, extra: object = {}) => ({
  operationId: 'a.getA',
  ...extra,
  responses: {
    200: {
      content: {
        'application/json': { schema: { type: 'object', properties: props } },
      },
    },
  },
});
const doc = (...ops: object[]): Doc => ({
  paths: Object.fromEntries(ops.map((o, i) => [i === 0 ? '/a' : `/b${i}`, { get: o }])),
});

describe('changes', () => {
  const before = doc(op({ id: { type: 'string' }, kind: { enum: ['a'] } }));

  it('classifies a new operation, a new field and a new output enum value as additive', () => {
    const after = doc(
      op({ id: { type: 'string' }, kind: { enum: ['a', 'b'] }, extra: { type: 'string' } }),
      { ...op({}), operationId: 'b.getB' },
    );
    const found = changes(before, after);
    expect(found.map((c) => [c.operationId, c.class, c.text])).toEqual([
      ['a.getA', 'notable', '200.kind: enum value "b" added'],
      ['a.getA', 'additive', '200.extra: field added'],
      ['b.getB', 'additive', 'new operation'],
    ]);
  });

  it('classifies a removed field as breaking, tied to its operation', () => {
    const found = changes(before, doc(op({ kind: { enum: ['a'] } })));
    expect(found).toEqual([
      { operationId: 'a.getA', op: 'GET /a', class: 'breaking', text: '200.id: field removed' },
    ]);
  });

  it('reports a new deprecation and an optional parameter, never a required one as additive', () => {
    const withParams = (required: boolean) =>
      doc(
        op(
          { id: { type: 'string' }, kind: { enum: ['a'] } },
          {
            deprecated: true,
            parameters: [{ in: 'query', name: 'q', required, schema: { type: 'string' } }],
          },
        ),
      );
    const optional = changes(before, withParams(false)).map((c) => c.text);
    expect(optional).toEqual(['optional parameter query:q added', 'deprecated']);
    expect(changes(before, withParams(true)).map((c) => c.class)).not.toContain('additive');
  });

  it('is empty for an identical document', () => {
    expect(changes(before, structuredClone(before))).toEqual([]);
  });
});

describe('changelog notes', () => {
  const change: Change = {
    operationId: 'a.getA',
    op: 'GET /a',
    class: 'additive',
    text: 'new operation',
  };

  const plan = (existing: Fragment | null, changed: Change[], legacy: Pending[] = []) =>
    planFragment({ existing, changed, legacy, today: '2026-12-01' });
  const fresh = plan(null, [change]) as Fragment;

  it('fails a change missing from every fragment and an entry with no note', () => {
    expect(changelogFailures([], [change])).toEqual([
      'GET /a new operation: not in a docs/api/changelog fragment; run npm run gen',
    ]);
    expect(changelogFailures(fresh.changes, [change])).toEqual([
      'GET /a new operation: needs a one-line note in its docs/api/changelog fragment',
    ]);
  });

  it('dates a fragment today on every run, keeps notes on regenerate and drops entries the diff lost', () => {
    expect(fresh.date).toBe('2026-12-01');
    const noted = {
      date: '2026-11-30',
      changes: [{ ...fresh.changes[0]!, note: 'List a things.' }],
    };
    expect(changelogFailures(noted.changes, [change])).toEqual([]);
    expect(plan(noted, [change])).toEqual({ ...noted, date: '2026-12-01' });
    expect(plan(noted, [])).toBeNull();
  });

  it('keeps a fragment for a diff that only changes a default, and asks for its note', () => {
    const before = doc(op({ n: { type: 'number', default: 1 } }));
    const after = doc(op({ n: { type: 'number', default: 2 } }));
    const found = changes(before, after);
    const kept = plan(null, found) as Fragment;
    expect(kept.changes.map((p) => [p.class, p.change])).toEqual([
      ['notable', '200.n: default changed from 1 to 2'],
    ]);
    expect(changelogFailures(kept.changes, found)).toEqual([
      'GET /a 200.n: default changed from 1 to 2: needs a one-line note in its docs/api/changelog fragment',
    ]);
  });

  it('writes no file for an empty diff', () => {
    expect(plan(null, [])).toBeNull();
  });

  it('refuses a note that is not one line', () => {
    const bad = [{ ...fresh.changes[0]!, note: 'a\nb' }];
    expect(changelogFailures(bad, [change])[0]).toMatch(/one line/);
  });

  it('self-heals: copies the note, never a notice, of a leftover unreleased.json for keys in the diff only', () => {
    const other: Change = { ...change, op: 'GET /b', operationId: 'b.getB' };
    const legacy: Pending[] = [
      { ...fresh.changes[0]!, note: 'List a things.', unversioned: true } as Pending,
      { ...fresh.changes[0]!, key: 'GET /z new operation', op: 'GET /z', note: 'Not mine.' },
    ];
    const healed = plan(null, [change, other], legacy) as Fragment;
    expect(healed.changes.map((p) => [p.key, p.note, p.notice])).toEqual([
      ['GET /a new operation', 'List a things.', undefined],
      ['GET /b new operation', '', undefined],
    ]);
  });

  it('an entry of a backfill file whose field was removed again is not checked against the spec', () => {
    const gone = { ...fresh.changes[0]!, note: 'x' };
    expect(changelogFailures([], [], { paths: {} }, [gone])).toEqual([]);
    expect(changelogFailures([gone], [], { paths: {} })).toHaveLength(1);
  });

  it('names the date in America/Los_Angeles and the branch as a slug', () => {
    expect(laDate(new Date('2026-12-01T03:00:00Z'))).toBe('2026-11-30');
    expect(laDate(new Date('2026-12-01T09:00:00Z'))).toBe('2026-12-01');
    expect(branchSlug('dx/Changelog_overhaul')).toBe('dx-changelog-overhaul');
    expect(branchSlug('')).toBe('change');
  });

  it('manages only the fragment named for this branch, never a backfill or a file of another PR', () => {
    expect(ownFragmentFile(['2026-11-25-backfill.json'], 'x')).toBeNull();
    expect(ownFragmentFile(['2026-11-25-backfill.json', '2026-11-29-b.json'], 'x')).toBeNull();
    expect(ownFragmentFile(['2026-11-28-a.json', '2026-11-29-x.json'], 'x')).toBe(
      '2026-11-29-x.json',
    );
    // A slug that merely ends the other branch's name is not a match.
    expect(ownFragmentFile(['2026-11-28-fix-x.json'], 'x')).toBeNull();
    // Two files of other branches stay as they are; gen then creates this branch's own file.
    expect(ownFragmentFile(['2026-11-28-a.json', '2026-11-29-b.json'], 'c')).toBeNull();
    expect(fragmentName('2026-12-01', 'c')).toBe('2026-12-01-c.json');
  });

  it('fails an own fragment dated before the newest day on the base, or not as its name says', () => {
    const own = (file: string, date: string) => ({ file, date });
    expect(fragmentDateFailures(null, '2026-12-01')).toEqual([]);
    expect(fragmentDateFailures(own('2026-12-01-x.json', '2026-12-01'), '2026-12-01')).toEqual([]);
    expect(fragmentDateFailures(own('2026-12-01-x.json', '2026-12-01'), '2026-12-03')[0]).toMatch(
      /older than 2026-12-03/,
    );
    expect(fragmentDateFailures(own('2026-12-05-x.json', '2026-12-01'), null)[0]).toMatch(
      /differs from its name/,
    );
  });

  it('exempts only operations a covering entry names', () => {
    expect(
      coveredOps([
        {
          date: 'd',
          entries: [
            { kind: 'Added', text: 'x', ops: ['a'], covers: true },
            { kind: 'Added', text: 'y', ops: ['b'] },
          ],
        },
      ]),
    ).toEqual(new Set(['a']));
  });

  it('a covering entry in a release the base already has covers nothing', () => {
    const files = [
      {
        date: '2026-11-20',
        entries: [{ kind: 'Added' as const, text: 'x', ops: ['a'], covers: true }],
      },
      {
        date: '2026-12-01',
        entries: [{ kind: 'Added' as const, text: 'y', ops: ['b'], covers: true }],
      },
    ];
    expect(coveredOps(files, new Set(['2026-11-20']))).toEqual(new Set(['b']));
  });
});

describe('stale pending entries', () => {
  const spec = {
    paths: {
      '/a': {
        get: {
          operationId: 'a.getA',
          responses: {
            '200': {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      kind: { type: 'string', enum: ['x', 'y'] },
                      items: { type: 'array', items: { type: 'object', properties: { id: {} } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
  const entry = (change: string, op = 'GET /a') => ({
    key: `${op} ${change}`,
    class: 'additive' as const,
    operationId: 'a.getA',
    op,
    change,
    note: 'A note.',
  });
  const stale = (change: string, op?: string) =>
    changelogFailures([entry(change, op)], [], spec).filter((f) => /no longer in the spec/.test(f));

  it('passes entries the spec still has', () => {
    expect(stale('200.kind: enum value "y" added')).toEqual([]);
    expect(stale('200.items[].id: field added')).toEqual([]);
    expect(stale('new operation')).toEqual([]);
    expect(stale('200.x: field removed')).toEqual([]);
  });

  it('fails an enum value, a field or an operation the spec lost', () => {
    expect(stale('200.kind: enum value "timed" added')).toHaveLength(1);
    expect(stale('200.items[].gone: field added')).toHaveLength(1);
    expect(stale('new operation', 'GET /b')).toHaveLength(1);
  });
});

describe('versions', () => {
  const v = (date: string, migration = 'Send the header.', sunset = '2026-12-20') => ({
    date,
    summary: 's',
    migration,
    sunset,
  });
  it('needs a migration note, and a version is never removed', () => {
    expect(versionFailures({ versions: [v('2026-11-20', ' ')] }, null)).toEqual([
      'versions.json: 2026-11-20 needs a migration note',
    ]);
    expect(versionFailures({ versions: [] }, { versions: [v('2026-11-20')] })).toEqual([
      'versions.json: 2026-11-20 was removed',
    ]);
  });
  it('needs a sunset on every version', () => {
    const bare = { date: '2026-11-20', summary: 's', migration: 'm' };
    expect(versionFailures({ versions: [bare] }, null)).toEqual([
      'versions.json: 2026-11-20 needs a sunset (YYYY-MM-DD)',
    ]);
  });
  it('the window is 1 month before general availability and 12 after', () => {
    expect(versionFailures({ versions: [v('2026-11-20')] }, null, null)).toEqual([]);
    expect(versionFailures({ versions: [v('2026-11-20', 'm', '2026-12-19')] }, null, null)).toEqual(
      ['versions.json: 2026-11-20 sunset must be at least 1 month after its date (2026-12-20)'],
    );
    expect(versionFailures({ versions: [v('2026-11-20')] }, null, '2026-11-21')).toEqual([]);
    expect(
      versionFailures({ versions: [v('2027-01-10', 'm', '2027-12-10')] }, null, '2027-01-01'),
    ).toEqual([
      'versions.json: 2027-01-10 sunset must be at least 12 months after its date (2028-01-10)',
    ]);
    expect(
      versionFailures({ versions: [v('2027-01-10', 'm', '2028-01-10')] }, null, '2027-01-01'),
    ).toEqual([]);
  });
  it('aliases: a date that is not a version, pointing at one', () => {
    const real = { versions: [v('2026-11-20'), v('2026-11-22', 'm', '2026-12-22')] };
    const f = (aliases: Record<string, string>, base: Versions | null = null) =>
      versionFailures({ ...real, aliases }, base, null);
    expect(f({ '2026-11-29': '2026-11-22' })).toEqual([]);
    expect(f({ '2026-11-22': '2026-11-20' })).toEqual([
      'versions.json: alias 2026-11-22 is also a version',
    ]);
    expect(f({ '2026-11-29': '2026-11-28' })).toEqual([
      'versions.json: alias 2026-11-29 must point at a version, not 2026-11-28',
    ]);
    expect(f({ '2026-11-28': '2026-11-22', '2026-11-29': '2026-11-28' })).toEqual([
      'versions.json: alias 2026-11-29 must point at a version, not 2026-11-28',
    ]);
  });
  it('alias lookups read own keys only', () => {
    const base = { versions: [v('toString')] };
    expect(versionFailures({ versions: [] }, base, null)).toContain(
      'versions.json: toString was removed',
    );
    expect(
      versionFailures({ versions: [] }, { versions: [], aliases: { constructor: 'x' } }, null),
    ).toEqual(['versions.json: alias constructor was removed']);
  });
  it('a date at base may become an alias, but never vanish', () => {
    const base = {
      versions: [v('2026-11-20'), v('2026-11-22', 'm', '2026-12-22'), v('2026-11-28')],
    };
    const next = { versions: [v('2026-11-20'), v('2026-11-22', 'm', '2026-12-22')] };
    expect(
      versionFailures({ ...next, aliases: { '2026-11-28': '2026-11-22' } }, base, null),
    ).toEqual([]);
    expect(versionFailures(next, base, null)).toEqual(['versions.json: 2026-11-28 was removed']);
  });
  it('an alias is never removed or retargeted older', () => {
    const real = [v('2026-11-20'), v('2026-11-22', 'm', '2026-12-22')];
    const base = { versions: real, aliases: { '2026-11-29': '2026-11-22' } };
    expect(versionFailures({ versions: real }, base, null)).toEqual([
      'versions.json: alias 2026-11-29 was removed',
    ]);
    expect(
      versionFailures({ versions: real, aliases: { '2026-11-29': '2026-11-20' } }, base, null),
    ).toEqual([
      'versions.json: alias 2026-11-29 moved to an older version (2026-11-20, was 2026-11-22)',
    ]);
    expect(
      versionFailures({ versions: real, aliases: { '2026-11-29': '2026-11-22' } }, base, null),
    ).toEqual([]);
  });
  it('addMonths clamps to the last day', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-22', 1)).toBe('2026-12-22');
    expect(addMonths('2026-12-15', 12)).toBe('2027-12-15');
  });
  it('a sunset never moves earlier than at base', () => {
    expect(
      versionFailures(
        { versions: [v('2026-11-20', 'm', '2026-12-21')] },
        { versions: [v('2026-11-20', 'm', '2026-12-25')] },
        null,
      ),
    ).toEqual(['versions.json: 2026-11-20 sunset moved earlier than 2026-12-25']);
  });
  it('sessionOnly: true only when a browser session alone reaches the operation', () => {
    const d: Doc = {
      paths: {
        '/a': { post: { security: [{ session: [] }] } },
        '/b': { post: { security: [{ apiKey: ['x'] }, { session: [] }] } },
        '/c': { post: {} },
        '/d': { post: { security: [{}] } },
      },
    };
    expect([...'abcd'].map((p) => sessionOnly(d, `POST /${p}`))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});
