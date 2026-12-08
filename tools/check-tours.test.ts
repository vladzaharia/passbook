import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LessonDefinition, LessonStep } from '../src/shared/tours/lesson-types.ts';
import { lesson as sample } from '../src/shared/tours/lessons/rehearsal-sample/lesson.ts';
import { type LessonEnv, lintLesson, proseLiterals } from './check-tours.ts';

const SAMPLE_SOURCE = readFileSync(
  resolve(import.meta.dirname, '../src/shared/tours/lessons/rehearsal-sample/lesson.ts'),
  'utf8',
);

const env: LessonEnv = {
  declared: new Set(['scope-switcher', 'tours-button']),
  adapters: new Set(['pass']),
  kinds: new Set(['pass']),
  kit: new Set(['template']),
  tourIds: new Set(['console']),
  plannedMinutes: { 'start-from-blueprint': 5 },
};

const doStep = (extra: Partial<LessonStep> = {}): LessonStep => ({
  kind: 'do',
  title: 'Open it',
  body: 'Press it.',
  target: 'tours-button',
  check: { clicked: 'tours-button' },
  ...extra,
});

/** The sample with one chapter whose steps are replaced. */
const withSteps = (
  steps: LessonStep[],
  over: Partial<LessonDefinition> = {},
): LessonDefinition => ({
  ...sample,
  ...over,
  chapters: [{ ...(sample.chapters[0] as LessonDefinition['chapters'][number]), steps }],
});

const problems = (l: LessonDefinition, source = SAMPLE_SOURCE) => lintLesson(l, source, env);

describe('check-tours lesson rules', () => {
  it('passes the sample', () => {
    expect(problems(sample)).toEqual([]);
  });

  it('refuses retired words typed in a step', () => {
    const src =
      "{ title: 'Learn', body: 'Open the kiosk.', hint: 'Ask a manager', result: 'QuadCode' }";
    expect(proseLiterals(src)).toHaveLength(4);
    const found = problems(sample, src);
    expect(found).toHaveLength(4);
    expect(found.every((p) => p.includes('retired word'))).toBe(true);
  });

  it('refuses a target no element declares', () => {
    expect(problems(withSteps([doStep({ target: 'nowhere' })]))).toEqual([
      'rehearsal-sample 1.1: data-tour="nowhere" is declared nowhere',
    ]);
  });

  it('lets only an outside step name a scanner id, and only a blocked chapter a pending one', () => {
    const scan = { ...env, scanner: new Set(['scan-verdict']), pending: new Set(['call-manager']) };
    const lint = (l: LessonDefinition) => lintLesson(l, SAMPLE_SOURCE, scan);
    const on = (target: string, extra: Partial<LessonStep> = {}) =>
      doStep({ target, check: { clicked: target }, ...extra });
    expect(lint(withSteps([on('scan-verdict', { in: 'outside' })]))).toEqual([]);
    expect(lint(withSteps([on('scan-verdict')]))[0]).toContain('"scan-verdict"');
    expect(lint(withSteps([on('call-manager', { in: 'outside' })]))[0]).toContain('"call-manager"');
    const blocked = withSteps([on('call-manager', { in: 'outside' })]);
    const chapter = { ...(blocked.chapters[0] as LessonDefinition['chapters'][number]) };
    expect(
      lint({
        ...blocked,
        chapters: [{ ...chapter, blockedUntil: 'marker:call-manager-1349' }],
      }),
    ).toEqual([]);
  });

  it('refuses a check target no element declares', () => {
    expect(problems(withSteps([doStep({ check: { clicked: 'ghost' } })]))[0]).toContain('"ghost"');
  });

  it('refuses two point steps within three', () => {
    const point = doStep({ kind: 'point', check: { next: true } });
    const found = problems(withSteps([point, point, doStep()], { minutes: 1 }));
    expect(found.some((p) => p.includes('more than one point step'))).toBe(true);
  });

  it('refuses a chapter that does not end on a checked step', () => {
    const noCheck = problems(withSteps([doStep(), doStep({ check: undefined })]));
    expect(noCheck.some((p) => p.includes('does not end on a checked step'))).toBe(true);
    const onlyNext = problems(
      withSteps([doStep(), doStep({ kind: 'point', check: { next: true } })]),
    );
    expect(onlyNext.some((p) => p.includes('does not end on a checked step'))).toBe(true);
  });

  it('refuses `next` on a do step', () => {
    const found = problems(
      withSteps([doStep({ check: { all: [{ next: true }, { clicked: 'tours-button' }] } })]),
    );
    expect(found).toEqual(['rehearsal-sample 1.1: `next` is only for point steps']);
  });

  it('refuses an entity without a web adapter', () => {
    const check = { entity: 'template', where: {} };
    expect(problems(withSteps([doStep({ check })]))).toEqual([
      'rehearsal-sample 1.1: entity "template" has no web adapter',
    ]);
  });

  it('refuses a mark without a server kind', () => {
    const l = withSteps([doStep({ check: { entity: 'pass', where: {}, mark: 'issued' } })]);
    expect(problems(l, SAMPLE_SOURCE)).toEqual([]);
    const lonely = { ...env, kinds: new Set<string>() };
    expect(lintLesson(l, SAMPLE_SOURCE, lonely)).toEqual([
      'rehearsal-sample 1.1: mark on "pass", which has no server kind',
    ]);
  });

  it('refuses a kit piece without a builder', () => {
    const l = withSteps([doStep()]);
    const bad = {
      ...l,
      chapters: [
        { ...(l.chapters[0] as LessonDefinition['chapters'][number]), needs: ['pass:alex'] },
      ],
    };
    expect(problems(bad)).toEqual([
      'rehearsal-sample: chapter 1 needs kit piece "pass:alex", which has no builder',
    ]);
    const ok = {
      ...bad,
      chapters: [
        { ...(bad.chapters[0] as LessonDefinition['chapters'][number]), needs: ['template'] },
      ],
    };
    expect(problems(ok)).toEqual([]);
  });

  it('refuses a retired word that arrives through imported copy', () => {
    const found = problems(withSteps([doStep({ body: 'Open the kiosk.' })]));
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('imported copy');
  });

  it('refuses paths that differ from paths.ts', () => {
    const found = problems({ ...sample, paths: ['launch-a-pass'] });
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('differ from paths.ts');
  });

  it('refuses minutes outside 20 % of paths.ts', () => {
    const l = {
      ...withSteps([doStep()]),
      id: 'start-from-blueprint',
      minutes: 8,
      paths: ['launch-a-pass', 'design-a-pass', 'print-cards-and-paper'],
    };
    const found = problems({
      ...l,
      chapters: [{ ...(l.chapters[0] as LessonDefinition['chapters'][number]), minutes: 8 }],
    });
    expect(found).toEqual(['start-from-blueprint: 8 min is not within 20 % of 5 min in paths.ts']);
  });

  it('refuses minutes that are not the chapters sum', () => {
    expect(problems(withSteps([doStep()], { minutes: 3 }))).toEqual([
      "rehearsal-sample: minutes 3 is not the chapters' sum 1",
    ]);
  });

  it('refuses an id that collides with a tour', () => {
    expect(problems({ ...sample, id: 'console' })).toContain('console: id collides with a tour');
  });

  it('refuses a role name in needs', () => {
    const l = { ...sample, needs: { caps: ['org_admin' as never] } };
    expect(problems(l)).toEqual(['rehearsal-sample: needs "org_admin", which is not a capability']);
  });
});
