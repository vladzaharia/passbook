import { describe, expect, it } from 'vitest';
import { PATHS } from '../../shared/tours/paths.ts';
import { byArea, filterLessons, NO_FILTER, pathState, visiblePaths } from './access.ts';
import { allPathLessons, lessonMeta, lessonRow, viewerOf } from './fixtures.ts';

const ids = (v: Parameters<typeof viewerOf>[0]) =>
  visiblePaths(PATHS, viewerOf(v)).map((p) => p.id);
const EVERY = [
  'templates:author',
  'passes:operate',
  'scanning:manage',
  'messages:send',
  'integrations:manage',
];

describe('path visibility', () => {
  it('hides the scanning paths without scanning:manage', () => {
    const hidden = ['run-a-door', 'design-the-scan-screen', 'set-up-a-lobby'];
    expect(ids({ caps: EVERY })).toEqual(expect.arrayContaining(hidden));
    const without = ids({ caps: EVERY.filter((c) => c !== 'scanning:manage') });
    for (const id of hidden) expect(without).not.toContain(id);
    expect(without).toContain('launch-a-pass');
  });

  it('shows a sandbox only the paths marked for it', () => {
    const seen = ids({ caps: EVERY, sandbox: true });
    expect(seen).toEqual(['launch-a-pass', 'design-a-pass', 'build-on-the-api']);
  });

  it('asks the plan for a path that names a feature', () => {
    const asked: string[] = [];
    const entitled = (k: string) => {
      asked.push(k);
      return false;
    };
    const seen = ids({ caps: EVERY, entitled: entitled as never });
    expect(asked).toEqual(expect.arrayContaining(['scanning.selfCheckIn']));
    expect(seen).not.toContain('set-up-a-lobby');
    expect(seen).toContain('run-a-door');
  });

  it('keeps platform paths to the platform scope', () => {
    expect(ids({ kind: 'platform' })).toEqual(['run-the-platform']);
    expect(ids({ caps: EVERY })).not.toContain('run-the-platform');
  });
});

describe('path state', () => {
  const path = PATHS.find((p) => p.id === 'launch-a-pass');
  if (!path) throw new Error('missing path');

  it('counts done lessons, minutes left and the next lesson', () => {
    const state = pathState(path, allPathLessons(), {
      'start-from-blueprint': lessonRow({ tourId: 'start-from-blueprint', status: 'done' }),
    });
    expect(state.done).toBe(1);
    expect(state.total).toBe(4);
    expect(state.next?.id).toBe('try-and-release');
    expect(state.minutesLeft).toBe(state.minutes - 5);
    expect(state.started).toBe(true);
  });

  it('leaves out lessons that cannot run here', () => {
    const state = pathState(path, [lessonMeta('issue-a-pass')], {});
    expect(state.lessons.map((l) => l.id)).toEqual(['issue-a-pass']);
    expect(state.started).toBe(false);
  });
});

describe('lesson filters', () => {
  const lessons = [
    lessonMeta('open-a-door', {
      area: 'Scanning',
      minutes: 12,
      needs: { caps: ['scanning:manage'] },
    }),
    lessonMeta('issue-a-pass', { minutes: 5 }),
  ];
  const done = { 'issue-a-pass': lessonRow({ tourId: 'issue-a-pass', status: 'done' }) };

  it('filters by search, done, time and need', () => {
    const run = (f: Partial<typeof NO_FILTER>) =>
      filterLessons(lessons, done, { ...NO_FILTER, ...f }).map((l) => l.id);
    expect(run({})).toEqual(['open-a-door', 'issue-a-pass']);
    expect(run({ query: 'DOOR' })).toEqual(['open-a-door']);
    expect(run({ notDone: true })).toEqual(['open-a-door']);
    expect(run({ underTen: true })).toEqual(['issue-a-pass']);
    expect(run({ need: 'scanning:manage' })).toEqual(['open-a-door']);
  });

  it('groups by area in first-seen order', () => {
    expect(byArea(lessons).map((g) => g.area)).toEqual(['Scanning', 'Passes']);
  });
});
