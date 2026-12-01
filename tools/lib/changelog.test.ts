import { describe, expect, it } from 'vitest';
import {
  branchSlug,
  changelogFailures,
  coveredOps,
  type Fragment,
  hasNewVersion,
  laDate,
  ownFragmentFile,
  type Pending,
  planFragment,
  sessionOnly,
  versionedBreaks,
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

  it('dates a new fragment today, keeps notes on regenerate and drops entries the diff lost', () => {
    expect(fresh.date).toBe('2026-12-01');
    const noted = {
      date: '2026-11-30',
      changes: [{ ...fresh.changes[0]!, note: 'List a things.' }],
    };
    expect(changelogFailures(noted.changes, [change])).toEqual([]);
    expect(plan(noted, [change])).toEqual(noted);
    expect(plan(noted, [])).toBeNull();
  });

  it('writes no file for an empty diff', () => {
    expect(plan(null, [])).toBeNull();
  });

  it('refuses a note that is not one line', () => {
    const bad = [{ ...fresh.changes[0]!, note: 'a\nb' }];
    expect(changelogFailures(bad, [change])[0]).toMatch(/one line/);
  });

  it('self-heals: copies the note and unversioned of a leftover unreleased.json for keys in the diff only', () => {
    const other: Change = { ...change, op: 'GET /b', operationId: 'b.getB' };
    const legacy: Pending[] = [
      { ...fresh.changes[0]!, note: 'List a things.', unversioned: true },
      { ...fresh.changes[0]!, key: 'GET /z new operation', op: 'GET /z', note: 'Not mine.' },
    ];
    const healed = plan(null, [change, other], legacy) as Fragment;
    expect(healed.changes.map((p) => [p.key, p.note, p.unversioned])).toEqual([
      ['GET /a new operation', 'List a things.', true],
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

  it('manages the fragment the base lacks, never a backfill, preferring the branch slug', () => {
    expect(ownFragmentFile(['2026-11-25-backfill.json'], 'x')).toBeNull();
    expect(ownFragmentFile(['2026-11-25-backfill.json', '2026-11-29-b.json'], 'x')).toBe(
      '2026-11-29-b.json',
    );
    expect(ownFragmentFile(['2026-11-28-a.json', '2026-11-29-x.json'], 'x')).toBe(
      '2026-11-29-x.json',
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
  const v = (date: string, migration = 'Send the header.') => ({ date, summary: 's', migration });
  it('needs a migration note, and a version is never removed', () => {
    expect(versionFailures({ versions: [v('2026-11-20', ' ')] }, null)).toEqual([
      'versions.json: 2026-11-20 needs a migration note',
    ]);
    expect(versionFailures({ versions: [] }, { versions: [v('2026-11-20')] })).toEqual([
      'versions.json: 2026-11-20 was removed',
    ]);
  });
  it('a breaking change needs a version the base lacks', () => {
    expect(hasNewVersion({ versions: [v('2026-11-20')] }, null)).toBe(true);
    expect(hasNewVersion({ versions: [v('2026-11-20')] }, { versions: [v('2026-11-20')] })).toBe(
      false,
    );
  });
  it('an unversioned entry covers only a request-side tightening', () => {
    const pending = [
      {
        key: 'POST /a body.t: unknown keys now refused',
        change: 'body.t: unknown keys now refused',
        unversioned: true,
      },
      { key: 'POST /a body.u: field removed', change: 'body.u: field removed' },
      { key: 'GET /b 200.x: field removed', change: '200.x: field removed', unversioned: true },
    ] as Pending[];
    expect(
      versionedBreaks(
        [
          'POST /a body.t: unknown keys now refused',
          'POST /a body.u: field removed',
          'GET /b 200.x: field removed',
        ],
        pending,
      ),
    ).toEqual(['POST /a body.u: field removed', 'GET /b 200.x: field removed']);
  });
});

describe('versionedBreaks for an unversioned enum value removal', () => {
  it('lets an unversioned enum value removal through', () => {
    const change = '200.items[].key: enum value "apps" removed';
    const key = `GET /a ${change}`;
    expect(
      versionedBreaks([key], [{ key, op: 'GET /a', change, unversioned: true }] as Pending[]),
    ).toEqual([]);
    expect(versionedBreaks([key], [{ key, op: 'GET /a', change }] as Pending[])).toEqual([key]);
  });
});

describe('versionedBreaks for a session-only status', () => {
  const pending = [
    {
      key: 'POST /a response 201 removed',
      op: 'POST /a',
      change: 'response 201 removed',
      unversioned: true,
    },
    { key: 'POST /b response 201 removed', op: 'POST /b', change: 'response 201 removed' },
    {
      key: 'POST /c response 201 removed',
      op: 'POST /c',
      change: 'response 201 removed',
      unversioned: true,
    },
  ] as Pending[];
  const broken = [
    'POST /a: response 201 removed',
    'POST /b: response 201 removed',
    'POST /c: response 201 removed',
  ];
  const browserDoc = (security: object[][]): Doc => ({
    paths: Object.fromEntries(
      ['a', 'b', 'c'].map((p, i) => [`/${p}`, { post: { security: security[i] } }]),
    ),
  });

  it('lets an unversioned status removal through only for an operation a browser session alone reaches', () => {
    const doc = browserDoc([
      [{ session: [] }],
      [{ session: [] }],
      [{ apiKey: ['x'] }, { session: [] }],
    ]);
    expect(versionedBreaks(broken, pending, (op) => sessionOnly(doc, op))).toEqual([
      'POST /b: response 201 removed',
      'POST /c: response 201 removed',
    ]);
  });

  it('refuses it by default, and when the operation has no security at all', () => {
    expect(versionedBreaks(broken, pending)).toEqual(broken);
    expect(sessionOnly({ paths: { '/a': { post: {} } } }, 'POST /a')).toBe(false);
    // An empty requirement is anonymous access, not the session.
    expect(sessionOnly({ paths: { '/a': { post: { security: [{}] } } } }, 'POST /a')).toBe(false);
  });
});

describe('versionedBreaks at a Sunset', () => {
  it('lets a removal at the Sunset through without a version, and keeps the rest', () => {
    expect(
      versionedBreaks(
        [
          'GET /a: operation removed at its Sunset 2027-11-25',
          'GET /b: operation removed before its Sunset 2027-11-25',
          'GET /c: operation removed',
        ],
        [],
      ),
    ).toEqual([
      'GET /b: operation removed before its Sunset 2027-11-25',
      'GET /c: operation removed',
    ]);
  });
});
