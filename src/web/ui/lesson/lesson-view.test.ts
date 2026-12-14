import { describe, expect, it } from 'vitest';
import type { LessonDefinition } from '../../../shared/tours/lesson-types.ts';
import { toView } from './lesson-view.ts';
import { IDLE, type LessonState, lessonReducer } from './machine.ts';

const def: LessonDefinition = {
  id: 'demo',
  version: 1,
  title: 'Demo',
  area: 'x',
  minutes: 3,
  scope: 'org',
  paths: [],
  routes: [],
  needs: { caps: [] },
  chapters: [
    {
      title: 'One',
      result: 'r',
      minutes: 1,
      steps: [
        { kind: 'do', title: 'Press it', body: 'Press it.', target: 'go', hint: 'Top right.' },
        { kind: 'point', title: 'Read it', body: 'Read it.', target: 'note' },
      ],
    },
    {
      title: 'Two',
      result: 'r',
      minutes: 1,
      steps: [{ kind: 'do', title: 'Fill', body: 'Fill.', target: 'f' }],
    },
  ],
};

const extras = {
  hintOpen: true,
  collapsed: false,
  control: 'Create',
  made: [{ id: 'a', kind: 'Template', label: 'Gym' }],
  failed: false,
  upNext: { id: 'next', title: 'Next' },
};
const start = (): LessonState =>
  lessonReducer(IDLE, {
    type: 'start',
    lessonId: 'demo',
    plan: [
      { steps: 2, blocked: false },
      { steps: 1, blocked: false },
    ],
  });

describe('toView', () => {
  it('is null while idle', () => {
    expect(toView(def, IDLE, extras)).toBeNull();
  });

  it('maps a do step with its place and the panel extras', () => {
    expect(toView(def, start(), extras)).toMatchInlineSnapshot(`
      {
        "blocked": null,
        "chapters": [
          {
            "id": "c0",
            "state": "current",
            "title": "One",
          },
          {
            "id": "c1",
            "state": "todo",
            "title": "Two",
          },
        ],
        "collapsed": false,
        "failed": false,
        "hintOpen": true,
        "lessonId": "demo",
        "made": [
          {
            "id": "a",
            "kind": "Template",
            "label": "Gym",
          },
        ],
        "phase": "seeking",
        "step": {
          "body": "Press it.",
          "control": "Create",
          "hint": "Top right.",
          "id": "0.0",
          "n": 1,
          "of": 3,
          "point": false,
          "title": "Press it",
        },
        "tick": 0,
        "title": "Demo",
        "upNext": {
          "id": "next",
          "title": "Next",
        },
      }
    `);
  });

  it('marks a point step, and a step with no hint has none', () => {
    const s = lessonReducer(start(), { type: 'skip' });
    expect(toView(def, s, extras)?.step).toMatchObject({
      id: '0.1',
      point: true,
      hint: null,
      n: 2,
    });
  });

  it('has no step once finished', () => {
    const s = lessonReducer(start(), { type: 'reset' });
    expect(toView(def, s, extras)).toBeNull();
    const done = { ...start(), phase: 'finished' as const, outcome: 'done' as const };
    expect(toView(def, done, extras)?.step).toBeNull();
  });

  it('reports what is missing in a blocked phase, by the step title, and the next chapter', () => {
    const last = lessonReducer(IDLE, {
      type: 'start',
      lessonId: 'demo',
      plan: [
        { steps: 2, blocked: false },
        { steps: 1, blocked: false },
      ],
      at: { chapter: 1 },
    });
    const s = lessonReducer(last, { type: 'missing', need: 'fill' });
    expect(toView(def, s, extras)).toMatchObject({
      phase: 'blocked',
      blocked: { need: 'Fill', next: null },
    });
  });

  it('names the next chapter when one is reachable', () => {
    const wide: LessonDefinition = {
      ...def,
      chapters: [...def.chapters, def.chapters[1] as never],
    };
    const s = lessonReducer(
      lessonReducer(IDLE, {
        type: 'start',
        lessonId: 'demo',
        plan: [
          { steps: 2, blocked: false },
          { steps: 1, blocked: false },
          { steps: 1, blocked: false },
        ],
      }),
      { type: 'missing', need: 'go' },
    );
    expect(toView(wide, s, extras)?.blocked).toEqual({ need: 'Press it', next: 'c1' });
  });

  it('falls back to the missing target when the step is out of range', () => {
    const s: LessonState = {
      ...start(),
      phase: 'blocked',
      chapter: 9,
      lack: { need: 'go', next: null },
    };
    expect(toView(def, s, extras)?.blocked).toEqual({ need: 'go', next: null });
  });

  it('a blocked phase with no lack has no blocked block', () => {
    const s: LessonState = { ...start(), phase: 'blocked', lack: null };
    expect(toView(def, s, extras)?.blocked).toBeNull();
  });
});
