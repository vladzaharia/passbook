import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { noticeFiles } from './changelog-files.ts';
import { type BreakingNotice, type NoticeFile, noticeFailures } from './changelog-notices.ts';

const notice = (over: Partial<BreakingNotice> = {}): BreakingNotice => ({
  id: 'thing-removed',
  title: 'Thing removed',
  reach: 'everyone',
  reason: 'pre-ga',
  affects: 'Clients that read thing.',
  before: 'thing existed',
  after: 'thing is gone',
  action: ['Stop reading thing.'],
  ...over,
});
const change = (over: object = {}) => ({
  key: 'GET /a 200.thing: field removed',
  op: 'GET /a',
  change: '200.thing: field removed',
  class: 'breaking' as const,
  notice: 'thing-removed',
  ...over,
});
const file = (over: Partial<NoticeFile> = {}): NoticeFile => ({
  file: '2026-11-28-x.json',
  date: '2026-11-28',
  breaking: [notice()],
  changes: [change()],
  ...over,
});
const run = (files: NoticeFile[], over: object = {}) =>
  noticeFailures({
    files,
    versions: ['2026-11-20', '2026-11-22'],
    baseVersions: ['2026-11-20', '2026-11-22'],
    diffKeys: new Set<string>(),
    ...over,
  });

describe('noticeFailures', () => {
  it('passes a described pre-ga change', () => {
    expect(run([file()])).toEqual([]);
  });

  it('says what to add and where when a breaking change has no notice', () => {
    const [m] = run([file({ changes: [change({ notice: undefined })] })]);
    expect(m).toContain(
      'needs "notice": "<id>" on its entry in docs/api/changelog/2026-11-28-x.json',
    );
    expect(m).toContain('"breaking" array');
  });

  it('refuses an unknown notice, an orphan, a repeated id and a thin notice', () => {
    expect(run([file({ changes: [change({ notice: 'nope' })] })]).join('\n')).toMatch(
      /nope.*no docs/,
    );
    expect(run([file({ changes: [] })]).join('\n')).toMatch(/no breaking change names it/);
    expect(run([file(), file({ file: 'b.json', changes: [] })]).join('\n')).toMatch(/already used/);
    const thin = run([
      file({ breaking: [notice({ title: 'Ends.', before: ' ', action: [] })] }),
    ]).join('\n');
    expect(thin).toMatch(/title/);
    expect(thin).toMatch(/before is empty/);
    expect(thin).toMatch(/action needs at least one step/);
  });

  it('names a notice that lives in another file', () => {
    const other = file({ file: 'b.json', date: '2026-11-26', changes: [] });
    expect(run([file({ breaking: [] }), other])).toEqual([]);
  });

  it('opt-in needs a listed version, new against base for a new change', () => {
    const optIn = (version?: string) =>
      file({
        breaking: [notice({ reach: 'opt-in', reason: undefined, ...(version ? { version } : {}) })],
      });
    expect(run([optIn()]).join('\n')).toMatch(/opt-in needs a version/);
    expect(run([optIn('2026-12-01')]).join('\n')).toMatch(/opt-in needs a version/);
    // 2026-11-29 is an alias in versions.json, so it is not in `versions`.
    expect(run([optIn('2026-11-29')]).join('\n')).toMatch(/opt-in needs a version/);
    expect(run([optIn('2026-11-22')])).toEqual([]);
    const diff = new Set([change().key]);
    expect(run([optIn('2026-11-22')], { diffKeys: diff }).join('\n')).toMatch(
      /version the base lacks/,
    );
    expect(run([optIn('2026-11-22')], { diffKeys: diff, baseVersions: null })).toEqual([]);
  });

  it('everyone needs a reason that holds', () => {
    const one = (n: Partial<BreakingNotice>, c: object = {}) =>
      file({ breaking: [notice(n)], changes: [change(c)] });
    expect(run([one({ reason: undefined })]).join('\n')).toMatch(/everyone needs a reason/);
    expect(run([one({ reason: 'safety-fix' })]).join('\n')).toMatch(/now refused/);
    expect(
      run([one({ reason: 'safety-fix' }, { change: 'body.t: unknown keys now refused' })]),
    ).toEqual([]);
    for (const change of [
      'body.t.id: now required',
      'body.t.id: input field removed',
      'POST /a: parameter q now required',
      'POST /a: request body now required',
    ])
      expect(run([one({ reason: 'safety-fix' }, { change })]).join('\n')).toMatch(/now refused/);
    for (const change of [
      'body.t.kind: enum value "a" removed',
      'param q: now restricted to an enum',
    ])
      expect(run([one({ reason: 'safety-fix' }, { change })])).toEqual([]);
    expect(run([one({ reason: 'console-only', action: [] })]).join('\n')).toMatch(
      /browser session/,
    );
    expect(run([one({ reason: 'console-only', action: [] })], { sessionOnly: () => true })).toEqual(
      [],
    );
    expect(run([one({ reason: 'sunset' })]).join('\n')).toMatch(/Sunset/);
    expect(
      run([one({ reason: 'sunset' }, { change: 'operation removed at its Sunset 2027-11-25' })]),
    ).toEqual([]);
  });

  it('pre-ga ends at GENERAL_AVAILABILITY', () => {
    expect(run([file()], { generalAvailability: '2026-12-01' })).toEqual([]);
    expect(run([file()], { generalAvailability: '2026-11-28' }).join('\n')).toMatch(/pre-ga ended/);
  });
});

describe('the real changelog', () => {
  const files = noticeFiles(resolve(import.meta.dirname, '../..'));
  it('names an existing notice on every breaking change, and every notice is named', () => {
    const ids = new Set(files.flatMap((f) => (f.breaking ?? []).map((n) => n.id)));
    const named = new Set<string>();
    for (const f of files)
      for (const c of f.changes)
        if (c.class === 'breaking') {
          expect(ids.has(c.notice ?? ''), `${f.file}: ${c.key}`).toBe(true);
          named.add(c.notice ?? '');
        }
    expect([...ids].filter((i) => !named.has(i))).toEqual([]);
    expect(ids.size).toBeGreaterThan(10);
  });
});
