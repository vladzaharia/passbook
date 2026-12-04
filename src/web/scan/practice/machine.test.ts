import { describe, expect, it } from 'vitest';
import type { PracticeStepId } from '../../../shared/contracts/scan-practice.ts';
import { initialRun, reduce, resumePoint } from './machine.ts';
import { stepsFor } from './steps.ts';
import { type PracticeEvent, type RunState, TURN_MS, TURN_SCANS } from './types.ts';

const T0 = 1_000_000;

function run(
  steps: PracticeStepId[],
  over: Partial<Extract<PracticeEvent, { type: 'start' }>> = {},
) {
  return reduce(initialRun(), {
    type: 'start',
    round: 'scanner',
    run: 'round',
    steps,
    mode: 'test',
    now: T0,
    ...over,
  });
}

function play(s: RunState, ...events: PracticeEvent[]) {
  const updates = [];
  for (const e of events) {
    const out = reduce(s, e);
    s = out.state;
    updates.push(...out.updates);
  }
  return { s, updates };
}

describe('start', () => {
  it('sends run_start and chapter_start', () => {
    const out = run(['scanner.m_groups'], { run: 'chapter', chapter: 'groups' });
    expect(out.updates).toEqual([
      { kind: 'run_start', round: 'scanner', run: 'chapter' },
      { kind: 'chapter_start', round: 'scanner', chapter: 'groups' },
    ]);
  });
  it('resume sends no run_start', () => {
    const out = run(['scanner.start', 'scanner.green'], {
      resume: { index: 1, stepsDone: ['scanner.start'] },
    });
    expect(out.updates).toEqual([]);
    expect(out.state.index).toBe(1);
  });
  it('is refused on a Live session', () => {
    const out = run(['scanner.start'], { mode: 'live' });
    expect(out.state.status).toBe('ended');
    expect(out.state.endedBy).toBe('live_session');
    expect(out.updates).toEqual([]);
  });
});

describe('guided steps and beats', () => {
  it('ends a one-beat step on its exit and ignores other exits', () => {
    const s0 = run(['scanner.start', 'scanner.green']).state;
    const wrong = reduce(s0, { type: 'exit', exit: 'verdict', now: T0 });
    expect(wrong.state.index).toBe(0);
    const ok = reduce(s0, { type: 'exit', exit: 'camera_live', now: T0 + 1 });
    expect(ok.state.index).toBe(1);
    expect(ok.updates).toEqual([{ kind: 'step_done', round: 'scanner', step: 'scanner.start' }]);
  });
  it('ticks beats in order; the last beat ends the step', () => {
    const s0 = run(['scanner.not_found', 'scanner.grey']).state;
    // beats: scan -> verdict, look_up -> lookup_closed
    expect(reduce(s0, { type: 'exit', exit: 'lookup_closed', now: T0 }).state.beatsDone).toBe(0);
    const a = reduce(s0, { type: 'exit', exit: 'verdict', now: T0 });
    expect(a.state.beatsDone).toBe(1);
    expect(a.updates).toEqual([]);
    const b = reduce(a.state, { type: 'exit', exit: 'lookup_closed', now: T0 });
    expect(b.state.index).toBe(1);
    expect(b.state.beatsDone).toBe(0);
    expect(b.updates).toEqual([{ kind: 'step_done', round: 'scanner', step: 'scanner.not_found' }]);
  });
  it('desk.find has three beats', () => {
    const { s, updates } = play(
      run(['desk.find'], { round: 'desk' }).state,
      { type: 'exit', exit: 'record_open', now: T0 },
      { type: 'exit', exit: 'checked_in', now: T0 },
      { type: 'exit', exit: 'undone', now: T0 },
    );
    expect(s.status).toBe('finished');
    expect(updates.map((u) => u.kind)).toEqual(['step_done', 'round_complete']);
  });
});

describe('read steps', () => {
  it('end on next', () => {
    const { s } = play(run(['scanner.grey', 'scanner.your_turn']).state, {
      type: 'exit',
      exit: 'next',
      now: T0,
    });
    expect(s.index).toBe(1);
  });
});

describe('Your call', () => {
  it('does not end on exits, only on an answer, and reports it', () => {
    const s0 = run(['scanner.your_call', 'scanner.red']).state;
    expect(reduce(s0, { type: 'exit', exit: 'choice', now: T0 }).state.index).toBe(0);
    const out = reduce(s0, { type: 'answer', answer: 'not_let_in', now: T0 });
    expect(out.state.index).toBe(1);
    expect(out.state.lastAnswer).toBe('not_let_in');
    expect(out.updates).toEqual([
      { kind: 'call_answered', round: 'scanner', step: 'scanner.your_call', answer: 'not_let_in' },
      { kind: 'step_done', round: 'scanner', step: 'scanner.your_call' },
    ]);
  });
  it('an answer on a guided step does nothing', () => {
    const s0 = run(['scanner.green', 'scanner.red']).state;
    expect(reduce(s0, { type: 'answer', answer: 'let_in', now: T0 }).state).toBe(s0);
  });
});

describe('Your turn', () => {
  const turn = () => run(['scanner.your_turn'], {}).state;
  it('counts kit scans and ends on the fourth', () => {
    let s = turn();
    for (let i = 1; i < TURN_SCANS; i++) {
      s = reduce(s, { type: 'scan', inKit: true, mode: 'test', now: T0 + i }).state;
      expect(s.status).toBe('running');
      expect(s.turnScans).toBe(i);
    }
    const out = reduce(s, { type: 'scan', inKit: true, mode: 'test', now: T0 + 9 });
    expect(out.state.status).toBe('finished');
    expect(out.updates.map((u) => u.kind)).toEqual(['step_done', 'round_complete']);
  });
  it('ends after two minutes', () => {
    const s = turn();
    expect(reduce(s, { type: 'tick', now: T0 + TURN_MS - 1 }).state.status).toBe('running');
    expect(reduce(s, { type: 'tick', now: T0 + TURN_MS }).state.status).toBe('finished');
  });
  it('approval Your turn ends on a decision', () => {
    const out = reduce(run(['approval.your_turn'], { round: 'approval' }).state, {
      type: 'exit',
      exit: 'decision',
      now: T0,
    });
    expect(out.state.status).toBe('finished');
  });
});

describe('exit rules', () => {
  const live = () => run(['scanner.green', 'scanner.yellow']).state;
  it('a code outside the kit ends practice', () => {
    const out = reduce(live(), { type: 'scan', inKit: false, mode: 'test', now: T0 });
    expect(out.state.status).toBe('ended');
    expect(out.state.endedBy).toBe('foreign_code');
  });
  it.each(['left_screen', 'session_ended', 'switch_staff', 'sign_in', 'approval_request'] as const)(
    '%s ends practice',
    (reason) => {
      const out = reduce(live(), { type: 'interrupt', reason });
      expect(out.state.status).toBe('ended');
      expect(out.state.endedBy).toBe(reason);
    },
  );
  it('the trainee can end it', () => {
    expect(reduce(live(), { type: 'end' }).state.endedBy).toBe('user_end');
  });
  it('a note or PIN dialog holds the end until it closes', () => {
    let s = reduce(live(), { type: 'busy', on: true, now: T0 }).state;
    s = reduce(s, { type: 'interrupt', reason: 'left_screen' }).state;
    expect(s.status).toBe('running');
    expect(s.pendingEnd).toBe('left_screen');
    s = reduce(s, { type: 'busy', on: false, now: T0 + 1 }).state;
    expect(s.status).toBe('ended');
    expect(s.endedBy).toBe('left_screen');
  });
  it('nothing happens to a run that is not going', () => {
    const idle = initialRun();
    expect(reduce(idle, { type: 'interrupt', reason: 'sign_in' }).state).toBe(idle);
    expect(reduce(idle, { type: 'exit', exit: 'verdict', now: T0 }).updates).toEqual([]);
  });
  it('two minutes idle raises the Continue offer; activity clears it', () => {
    let s = reduce(live(), { type: 'tick', now: T0 + 120_000 }).state;
    expect(s.idle).toBe(true);
    s = reduce(s, { type: 'scan', inKit: true, mode: 'test', now: T0 + 121_000 }).state;
    expect(s.idle).toBe(false);
  });
});

describe('Live guard', () => {
  it('a Live scan never counts and ends the run', () => {
    const s0 = run(['scanner.your_turn']).state;
    const out = reduce(s0, { type: 'scan', inKit: true, mode: 'live', now: T0 });
    expect(out.state.status).toBe('ended');
    expect(out.state.turnScans).toBe(0);
    expect(out.state.endedBy).toBe('live_session');
  });
  it('a switch to Live ends the run', () => {
    const out = reduce(run(['scanner.green']).state, { type: 'session', mode: 'live' });
    expect(out.state.endedBy).toBe('live_session');
  });
});

describe('skip, pause, chapter reset', () => {
  it('a skipped step is not done, and a run with a skip is not complete', () => {
    const { s, updates } = play(
      run(['scanner.green', 'scanner.red']).state,
      { type: 'skip', now: T0 },
      { type: 'exit', exit: 'held_3s', now: T0 },
    );
    expect(s.skipped).toEqual(['scanner.green']);
    expect(s.stepsDone).toEqual(['scanner.red']);
    expect(updates.map((u) => u.kind)).toEqual(['step_done']);
    expect(s.status).toBe('finished');
  });
  it('pause holds and resume continues', () => {
    let s = reduce(run(['scanner.green']).state, { type: 'pause', now: T0 }).state;
    expect(reduce(s, { type: 'exit', exit: 'verdict', now: T0 }).state.status).toBe('paused');
    s = reduce(s, { type: 'resume', now: T0 + 5 }).state;
    expect(s.status).toBe('running');
  });
  it('chapter reset clears progress and tells the server', () => {
    const start = run(['scanner.m_groups', 'scanner.not_found'], {
      run: 'chapter',
      chapter: 'groups',
    }).state;
    const stepped = reduce(start, { type: 'exit', exit: 'checked_in', now: T0 }).state;
    const out = reduce(stepped, { type: 'resetChapter', now: T0 + 1 });
    expect(out.state.index).toBe(0);
    expect(out.state.stepsDone).toEqual([]);
    expect(out.updates).toEqual([{ kind: 'chapter_reset', round: 'scanner', chapter: 'groups' }]);
  });
  it('chapter reset outside a chapter does nothing', () => {
    expect(reduce(run(['scanner.green']).state, { type: 'resetChapter', now: T0 }).updates).toEqual(
      [],
    );
  });
});

describe('steps and resume', () => {
  it('round steps follow the modules on', () => {
    expect(stepsFor('round', 'scanner')).toHaveLength(10);
    expect(stepsFor('round', 'scanner', ['approval'])).toHaveLength(11);
    expect(stepsFor('rusty', 'scanner')).toEqual([
      'scanner.yellow',
      'scanner.your_call',
      'scanner.red',
      'scanner.grey',
    ]);
    expect(stepsFor('chapter', 'scanner', [], 'approval')[0]).toBe('approval.ask');
  });
  const row = (currentStep: string | null, stepsDone: string[]) => ({
    staffId: 's',
    round: 'scanner' as const,
    state: 'in_progress' as const,
    run: 'round' as const,
    currentStep,
    chapter: null,
    stepsDone,
    kitEdition: null,
    practisedAt: null,
    updatedAt: 1,
  });
  it('continues from the stored step and ignores steps it does not know', () => {
    const steps = stepsFor('round', 'scanner', ['approval']);
    expect(resumePoint(row('scanner.red', ['scanner.start', 'scanner.future']), steps)).toEqual({
      index: 4,
      stepsDone: ['scanner.start'],
    });
    expect(resumePoint(row('scanner.future', []), steps)).toBeNull();
    expect(resumePoint(undefined, steps)).toBeNull();
  });
});

describe('review fixes', () => {
  it('a paused run ends on a foreign or Live scan', () => {
    const paused = reduce(run(['scanner.green']).state, { type: 'pause', now: T0 }).state;
    const foreign = reduce(paused, { type: 'scan', inKit: false, mode: 'test', now: T0 });
    expect(foreign.state.endedBy).toBe('foreign_code');
    const live = reduce(paused, { type: 'scan', inKit: true, mode: 'live', now: T0 });
    expect(live.state.endedBy).toBe('live_session');
    const own = reduce(paused, { type: 'scan', inKit: true, mode: 'test', now: T0 });
    expect(own.state.status).toBe('paused');
  });
  it('round_complete waits for every step, also after a resume', () => {
    const steps: PracticeStepId[] = ['scanner.green', 'scanner.red'];
    const first = play(
      run(steps).state,
      { type: 'skip', now: T0 },
      { type: 'interrupt', reason: 'left_screen' },
    ).s;
    const resumed = run(steps, { resume: { index: 1, stepsDone: first.stepsDone } }).state;
    const { updates } = play(resumed, { type: 'exit', exit: 'held_3s', now: T0 });
    expect(updates.map((u) => u.kind)).toEqual(['step_done']);
    const all = play(run(steps, { resume: { index: 1, stepsDone: ['scanner.green'] } }).state, {
      type: 'exit',
      exit: 'held_3s',
      now: T0,
    });
    expect(all.updates.map((u) => u.kind)).toEqual(['step_done', 'round_complete']);
  });
  it('the Your turn clock stops while paused', () => {
    const s0 = run(['scanner.your_turn']).state;
    const paused = reduce(s0, { type: 'pause', now: T0 + 1000 }).state;
    const resumed = reduce(paused, { type: 'resume', now: T0 + TURN_MS * 2 }).state;
    const out = reduce(resumed, { type: 'tick', now: T0 + TURN_MS * 2 + 1000 });
    expect(out.state.status).toBe('running');
    expect(out.state.stepsDone).toEqual([]);
  });
});
