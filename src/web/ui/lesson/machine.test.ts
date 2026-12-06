import { describe, expect, it } from 'vitest';
import {
  type ChapterPlan,
  chapterState,
  flatIndex,
  IDLE,
  type LessonAction,
  type LessonState,
  lessonReducer,
  locate,
  MIN_REACHABLE,
  nextReachable,
  position,
  reachableSteps,
} from './machine.ts';

const route = { id: '/admin/templates', params: {} };
const PLAN: readonly ChapterPlan[] = [
  { steps: 2, blocked: false },
  { steps: 3, blocked: true },
  { steps: 2, blocked: false },
];

const run = (actions: readonly LessonAction[], from: LessonState = IDLE) =>
  actions.reduce(lessonReducer, from);
const start = (plan = PLAN, at?: { chapter: number; step?: number }) =>
  run([{ type: 'start', lessonId: 'l', plan, at }]);
const seeking = (plan = PLAN) => start(plan);
const onStep = () => run([{ type: 'found', route }], seeking());
const passed = () => run([{ type: 'passed' }], onStep());

describe('start', () => {
  it('begins at the first reachable chapter, seeking', () => {
    const s = start();
    expect(s).toMatchObject({
      lessonId: 'l',
      chapter: 0,
      step: 0,
      phase: 'seeking',
      outcome: null,
    });
  });

  it('skips a blocked first chapter', () => {
    expect(start([{ steps: 2, blocked: true }, ...PLAN]).chapter).toBe(1);
  });

  it('resumes inside a chapter and clamps a stored position', () => {
    expect(start(PLAN, { chapter: 2, step: 1 })).toMatchObject({ chapter: 2, step: 1 });
    expect(start(PLAN, { chapter: 2, step: 9 }).step).toBe(1);
    expect(start(PLAN, { chapter: 2, step: -4 }).step).toBe(0);
    expect(start(PLAN, { chapter: 99 })).toMatchObject({ chapter: 2, step: 0 });
    expect(start(PLAN, { chapter: -3 }).chapter).toBe(0);
  });

  it('moves a resume point in a blocked chapter to the next reachable one, at its start', () => {
    expect(start(PLAN, { chapter: 1, step: 2 })).toMatchObject({ chapter: 2, step: 0 });
  });

  it('finishes quietly when nothing is reachable after the resume point', () => {
    const s = start(PLAN, { chapter: 1 });
    expect(s.chapter).toBe(2);
    const none = start(
      [
        { steps: 3, blocked: false },
        { steps: 3, blocked: true },
      ],
      { chapter: 1 },
    );
    expect(none).toMatchObject({ phase: 'finished', outcome: 'done' });
  });

  it('finishes quietly on an empty plan or a single reachable step', () => {
    expect(start([])).toMatchObject({ phase: 'finished', outcome: 'quiet' });
    expect(start([{ steps: 1, blocked: false }])).toMatchObject({
      phase: 'finished',
      outcome: 'quiet',
    });
    expect(start([{ steps: 2, blocked: false }])).toMatchObject({ phase: 'seeking' });
    expect(start([{ steps: 3, blocked: true }])).toMatchObject({
      phase: 'finished',
      outcome: 'quiet',
    });
  });
});

describe('transitions', () => {
  it('found sets the anchor only while seeking', () => {
    expect(onStep()).toMatchObject({ phase: 'step', anchor: route });
    const s = onStep();
    expect(lessonReducer(s, { type: 'found', route: { id: 'x', params: {} } })).toBe(s);
  });

  it('passed ticks once and only from step', () => {
    const p = passed();
    expect(p).toMatchObject({ phase: 'passed', tick: 1 });
    expect(lessonReducer(p, { type: 'passed' })).toBe(p);
    const s = seeking();
    expect(lessonReducer(s, { type: 'passed' })).toBe(s);
  });

  it('advance goes to the next step in the chapter', () => {
    expect(lessonReducer(passed(), { type: 'advance' })).toMatchObject({
      chapter: 0,
      step: 1,
      phase: 'seeking',
      anchor: null,
      done: [],
    });
  });

  it('advance past the last step marks the chapter done and skips blocked chapters', () => {
    const s = run(
      [{ type: 'advance' }, { type: 'found', route }, { type: 'passed' }, { type: 'advance' }],
      passed(),
    );
    expect(s).toMatchObject({ chapter: 2, step: 0, phase: 'seeking', done: [0] });
  });

  it('advance outside passed is ignored', () => {
    const s = onStep();
    expect(lessonReducer(s, { type: 'advance' })).toBe(s);
  });

  it('finishes done after the last step of the last reachable chapter', () => {
    const plan = [{ steps: 2, blocked: false }];
    const s = run(
      [{ type: 'skip' }, { type: 'found', route }, { type: 'passed' }, { type: 'advance' }],
      start(plan),
    );
    expect(s).toMatchObject({ phase: 'finished', outcome: 'done', done: [0], skipped: ['0.0'] });
  });

  it('skip works while seeking, on a step and on a wrong turn, and records the step', () => {
    expect(lessonReducer(seeking(), { type: 'skip' })).toMatchObject({ step: 1, skipped: ['0.0'] });
    expect(lessonReducer(onStep(), { type: 'skip' })).toMatchObject({ step: 1, skipped: ['0.0'] });
    const wrong = run([{ type: 'route', ok: false }], onStep());
    expect(lessonReducer(wrong, { type: 'skip' })).toMatchObject({ step: 1, phase: 'seeking' });
  });

  it('skip is ignored when passed, paused, blocked and finished', () => {
    for (const s of [passed(), run([{ type: 'pause' }], seeking())]) {
      expect(lessonReducer(s, { type: 'skip' })).toBe(s);
    }
    const fin = start([]);
    expect(lessonReducer(fin, { type: 'skip' })).toBe(fin);
  });

  it('route flips a step to wrongTurn and a wrongTurn back to seeking', () => {
    const wrong = run([{ type: 'route', ok: false }], onStep());
    expect(wrong.phase).toBe('wrongTurn');
    expect(lessonReducer(wrong, { type: 'route', ok: true }).phase).toBe('seeking');
    expect(lessonReducer(wrong, { type: 'route', ok: false })).toBe(wrong);
    const s = onStep();
    expect(lessonReducer(s, { type: 'route', ok: true })).toBe(s);
    const seek = seeking();
    expect(lessonReducer(seek, { type: 'route', ok: true })).toBe(seek);
  });

  it('a seek on the wrong page is a wrong turn, never a missing control', () => {
    const wrong = lessonReducer(seeking(), { type: 'route', ok: false });
    expect(wrong).toMatchObject({ phase: 'wrongTurn', missed: [], anchor: null });
    expect(lessonReducer(wrong, { type: 'route', ok: true }).phase).toBe('seeking');
  });

  it('a late control brings a blocked chapter back and takes it off missed', () => {
    const blocked = run([{ type: 'missing', need: 'x' }], seeking());
    expect(blocked).toMatchObject({ phase: 'blocked', missed: [0] });
    const back = lessonReducer(blocked, { type: 'found', route });
    expect(back).toMatchObject({
      phase: 'step',
      anchor: route,
      lack: null,
      missed: [],
      chapter: 0,
    });
    expect(reachableSteps(back)).toBe(4);
    expect(chapterState(back, 0)).toBe('current');
  });

  it('found in blocked is ignored once the lesson moved on', () => {
    const moved = run([{ type: 'missing', need: 'x' }, { type: 'nextChapter' }], seeking());
    expect(moved.phase).toBe('seeking');
    expect(lessonReducer(moved, { type: 'found', route }).chapter).toBe(2);
    const paused = run([{ type: 'pause' }], seeking());
    expect(lessonReducer(paused, { type: 'found', route })).toBe(paused);
  });

  it('a chapter with every step skipped is left, not done', () => {
    const plan = [
      { steps: 2, blocked: false },
      { steps: 2, blocked: false },
    ];
    const s = run([{ type: 'skip' }, { type: 'skip' }], start(plan));
    expect(s).toMatchObject({ chapter: 1, done: [], left: [0] });
    expect(chapterState(s, 0)).toBe('skipped');
    const some = run(
      [{ type: 'skip' }, { type: 'found', route }, { type: 'passed' }, { type: 'advance' }],
      start(plan),
    );
    expect(some).toMatchObject({ chapter: 1, done: [0], left: [] });
  });

  it('back returns a wrong turn to seeking, nothing else', () => {
    const wrong = run([{ type: 'route', ok: false }], onStep());
    expect(lessonReducer(wrong, { type: 'back' }).phase).toBe('seeking');
    const s = onStep();
    expect(lessonReducer(s, { type: 'back' })).toBe(s);
  });

  it('pause and resume', () => {
    for (const from of [seeking(), onStep(), run([{ type: 'route', ok: false }], onStep())]) {
      const paused = lessonReducer(from, { type: 'pause' });
      expect(paused.phase).toBe('paused');
      expect(lessonReducer(paused, { type: 'resume' }).phase).toBe('seeking');
    }
    const p = passed();
    expect(lessonReducer(p, { type: 'pause' })).toBe(p);
    const s = onStep();
    expect(lessonReducer(s, { type: 'resume' })).toBe(s);
  });

  it('reset goes back to idle', () => {
    expect(lessonReducer(onStep(), { type: 'reset' })).toBe(IDLE);
  });

  it('every action is ignored when idle or finished', () => {
    const fin = start([]);
    for (const a of [
      { type: 'found', route },
      { type: 'missing', need: 'x' },
      { type: 'passed' },
      { type: 'advance' },
      { type: 'skip' },
      { type: 'route', ok: false },
      { type: 'back' },
      { type: 'pause' },
      { type: 'resume' },
      { type: 'nextChapter' },
    ] as const) {
      expect(lessonReducer(IDLE, a)).toBe(IDLE);
      expect(lessonReducer(fin, a)).toBe(fin);
    }
  });
});

describe('missing control', () => {
  it('blocks, names the next reachable chapter and marks this one missed', () => {
    const s = run([{ type: 'missing', need: 'create-template' }], seeking());
    expect(s).toMatchObject({
      phase: 'blocked',
      missed: [0],
      lack: { need: 'create-template', next: 2 },
    });
  });

  it('is ignored outside seeking', () => {
    const s = onStep();
    expect(lessonReducer(s, { type: 'missing', need: 'x' })).toBe(s);
  });

  it('finishes when fewer than MIN_REACHABLE steps remain', () => {
    expect(MIN_REACHABLE).toBe(2);
    const plan = [
      { steps: 2, blocked: false },
      { steps: 1, blocked: false },
    ];
    const s = run([{ type: 'missing', need: 'x' }], start(plan));
    expect(s).toMatchObject({ phase: 'finished', outcome: 'quiet', missed: [0] });
  });

  it('blocked with nothing after has no next chapter', () => {
    const plan = [
      { steps: 2, blocked: false },
      { steps: 2, blocked: false },
    ];
    const s = run([{ type: 'missing', need: 'x' }], start(plan, { chapter: 1 }));
    expect(s.lack).toEqual({ need: 'x', next: null });
  });

  it('nextChapter after blocked enters the next reachable chapter without marking it left', () => {
    const s = run([{ type: 'missing', need: 'x' }, { type: 'nextChapter' }], seeking());
    expect(s).toMatchObject({ chapter: 2, step: 0, phase: 'seeking', lack: null, left: [] });
    expect(chapterState(s, 0)).toBe('skipped');
  });

  it('nextChapter after blocked with nothing next finishes', () => {
    const plan = [
      { steps: 2, blocked: false },
      { steps: 2, blocked: false },
    ];
    const s = run(
      [{ type: 'missing', need: 'x' }, { type: 'nextChapter' }],
      start(plan, { chapter: 1 }),
    );
    expect(s).toMatchObject({ phase: 'finished', outcome: 'done' });
  });
});

describe('nextChapter', () => {
  it('on the last passed step of a chapter completes it', () => {
    const s = run(
      [{ type: 'advance' }, { type: 'found', route }, { type: 'passed' }, { type: 'nextChapter' }],
      passed(),
    );
    expect(s).toMatchObject({ chapter: 2, done: [0], left: [] });
  });

  it('mid-chapter leaves it behind', () => {
    const s = lessonReducer(onStep(), { type: 'nextChapter' });
    expect(s).toMatchObject({ chapter: 2, left: [0], done: [] });
    expect(chapterState(s, 0)).toBe('skipped');
  });

  it('on a passed step that is not the last also leaves the chapter', () => {
    expect(lessonReducer(passed(), { type: 'nextChapter' })).toMatchObject({
      chapter: 2,
      left: [0],
    });
  });

  it('leaving the last reachable chapter finishes', () => {
    const s = lessonReducer(start(PLAN, { chapter: 2 }), { type: 'nextChapter' });
    expect(s).toMatchObject({ phase: 'finished', outcome: 'quiet', left: [2] });
  });
});

describe('derived values', () => {
  it('nextReachable and reachableSteps ignore blocked and missed chapters', () => {
    const s = seeking();
    expect(nextReachable(s, 0)).toBe(2);
    expect(nextReachable(s, 2)).toBeNull();
    expect(reachableSteps(s)).toBe(4);
    expect(reachableSteps({ ...s, missed: [2] })).toBe(2);
  });

  it('position counts reachable steps only', () => {
    expect(position(seeking())).toEqual({ n: 1, of: 4 });
    expect(position(start(PLAN, { chapter: 2, step: 1 }))).toEqual({ n: 4, of: 4 });
  });

  it('chapterState', () => {
    const s = run(
      [{ type: 'advance' }, { type: 'found', route }, { type: 'passed' }, { type: 'advance' }],
      passed(),
    );
    expect(chapterState(s, 0)).toBe('done');
    expect(chapterState(s, 1)).toBe('skipped');
    expect(chapterState(s, 2)).toBe('current');
    expect(chapterState(seeking(), 99)).toBe('todo');
    expect(chapterState(start(PLAN, { chapter: 2 }), 0)).toBe('todo');
    const fin = start([{ steps: 2, blocked: false }]);
    expect(chapterState({ ...fin, phase: 'finished' }, 0)).toBe('todo');
  });

  it('flatIndex and locate round-trip and clamp', () => {
    expect(flatIndex(PLAN, 2, 1)).toBe(6);
    expect(flatIndex(PLAN, 0, 1)).toBe(1);
    expect(flatIndex(PLAN, 5, 0)).toBe(7);
    expect(locate(PLAN, 6)).toEqual({ chapter: 2, step: 1 });
    expect(locate(PLAN, 2)).toEqual({ chapter: 1, step: 0 });
    expect(locate(PLAN, 99)).toEqual({ chapter: 2, step: 1 });
    expect(locate(PLAN, -1)).toEqual({ chapter: 0, step: 0 });
    expect(locate([], 3)).toEqual({ chapter: 0, step: 0 });
  });
});

describe('a lesson skipped end to end', () => {
  it('finishes quiet, not done', () => {
    const plan = [
      { steps: 1, blocked: false },
      { steps: 1, blocked: false },
    ];
    const s = run(
      [{ type: 'found', route }, { type: 'skip' }, { type: 'found', route }, { type: 'skip' }],
      start(plan),
    );
    expect(s).toMatchObject({ phase: 'finished', outcome: 'quiet', left: [0, 1], done: [] });
  });
});
