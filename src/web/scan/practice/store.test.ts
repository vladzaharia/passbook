import { describe, expect, it, vi } from 'vitest';
import type { PracticeProgressUpdate } from '../../../shared/contracts/scan-practice.ts';
import { verdict } from '../../../shared/staff-training/rule.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { createPracticeStore } from './store.ts';
import type { SeenNote } from './triggers.ts';
import { createSeenNotes, firstRealNote, rustyOffered } from './triggers.ts';

const DAY = 86_400_000;

function setup(mode: 'live' | 'test' = 'test', lastShiftAt: number | null = null) {
  const sent: PracticeProgressUpdate[] = [];
  const store = createPracticeStore({
    sync: { send: async (u) => void sent.push(u) },
    now: () => 10 * DAY,
    mode,
    inKit: (c) => c.startsWith('P'),
    lastShiftAt,
  });
  return { sent, store };
}

describe('store', () => {
  it('exposes a typed snapshot of the current step', () => {
    const { store, sent } = setup();
    store.startRun({ round: 'scanner', run: 'round' });
    const s = store.getSnapshot();
    expect(s.step?.id).toBe('scanner.start');
    expect([s.stepNumber, s.stepCount]).toEqual([1, 10]);
    expect(s.available).toBe(true);
    expect(sent).toEqual([{ kind: 'run_start', round: 'scanner', run: 'round' }]);
  });
  it('never runs against a Live session', () => {
    const { store, sent } = setup('live');
    expect(store.getSnapshot().available).toBe(false);
    store.startRun({ round: 'scanner', run: 'round' });
    expect(store.getSnapshot().run.status).toBe('ended');
    expect(sent).toEqual([]);
  });
  it('a Live scan never counts as practice', () => {
    const { store } = setup();
    store.startRun({ round: 'scanner', run: 'rusty' });
    store.setMode('live');
    store.scanned('P1');
    expect(store.getSnapshot().run.stepsDone).toEqual([]);
    expect(store.getSnapshot().endedBy).toBe('live_session');
  });
  it('a code outside the kit ends practice', () => {
    const { store } = setup();
    store.startRun({ round: 'scanner', run: 'round' });
    store.scanned('REAL-1');
    expect(store.getSnapshot().endedBy).toBe('foreign_code');
  });
  it('reports Your turn count and notifies subscribers', () => {
    const { store } = setup();
    let n = 0;
    store.subscribe(() => n++);
    store.startRun({ round: 'approval', run: 'round' });
    expect(n).toBe(1);
    expect(store.getSnapshot().turnLeft).toBeNull();
  });
  it('offers Rusty after 60 days without a shift', () => {
    expect(setup('test', 10 * DAY - 59 * DAY).store.getSnapshot().rusty).toBe(false);
    expect(setup('test', 10 * DAY - 61 * DAY).store.getSnapshot().rusty).toBe(true);
  });
});

describe('triggers', () => {
  it('rusty needs 60 days and a shift on record', () => {
    expect(rustyOffered(null, 100 * DAY)).toBe(false);
    expect(rustyOffered(0, 59 * DAY)).toBe(false);
    expect(rustyOffered(0, 60 * DAY)).toBe(true);
  });
  const seen = new Set<string>();
  it('first real verdict note: yellow, red, grey not practised, once', () => {
    const base = { real: true, stepsDone: [], seen } as const;
    expect(firstRealNote({ ...base, verdict: verdict('capacity_full') })).toBe('capacity_full');
    expect(firstRealNote({ ...base, verdict: { tone: 'green', word: 'checkedIn' } })).toBeNull();
    expect(firstRealNote({ ...base, real: false, verdict: verdict('capacity_full') })).toBeNull();
    expect(
      firstRealNote({
        ...base,
        seen: new Set(['capacity_full']),
        verdict: verdict('capacity_full'),
      }),
    ).toBeNull();
    expect(
      firstRealNote({ ...base, stepsDone: ['scanner.red'], verdict: verdict('voided') }),
    ).toBeNull();
  });
  it('the store notes a real verdict once and remembers it per person', async () => {
    const kv = createMemoryKeyValue<SeenNote>();
    const mk = () =>
      createPracticeStore({
        sync: { send: async () => {} },
        now: () => 1,
        mode: 'live',
        inKit: () => false,
        seen: createSeenNotes(kv, 'staff-1'),
      });
    const a = mk();
    await a.loadSeen();
    expect(a.verdictShown('X', verdict('not_found'))).toBe('not_found');
    expect(a.getSnapshot().firstRealNote).toBe('not_found');
    expect(a.verdictShown('X', verdict('not_found'))).toBeNull();
    a.dismissNote();
    await vi.waitFor(async () => expect(await kv.all()).toHaveLength(1));
    const b = mk();
    await b.loadSeen();
    expect(b.verdictShown('X', verdict('not_found'))).toBeNull();
    // a practice scan on a Test session is never a real verdict
    const t = createPracticeStore({
      sync: { send: async () => {} },
      now: () => 1,
      mode: 'test',
      inKit: () => true,
    });
    expect(t.verdictShown('P1', verdict('not_found'))).toBeNull();
  });
  it('Continue practice resumes from the run that just ended', () => {
    const { store, sent } = setup();
    store.startRun({ round: 'scanner', run: 'round' });
    const exits = ['verdict', 'verdict', 'verdict', 'verdict'] as const;
    for (const x of exits) store.dispatch({ type: 'exit', exit: x, now: 1 });
    const at = store.getSnapshot().run.index;
    store.dispatch({ type: 'interrupt', reason: 'left_screen' });
    expect(store.getSnapshot().continueAt?.stepNumber).toBe(at + 1);
    sent.length = 0;
    store.startRun({ round: 'scanner', run: 'round', resume: true });
    const s = store.getSnapshot().run;
    expect(s.status).toBe('running');
    expect(s.index).toBe(at);
    expect(s.stepsDone.length).toBe(at);
    expect(sent).toEqual([]);
  });
  it('the first-real-note check counts steps done in other rounds', () => {
    const { store } = setup('live');
    store.hydrate(
      [
        {
          round: 'scanner',
          run: null,
          currentStep: null,
          chapter: null,
          stepsDone: ['scanner.not_found'],
          state: 'practised',
        } as never,
      ],
      'desk',
    );
    expect(store.verdictShown('X', verdict('not_found'))).toBeNull();
  });

  it('setDeps publishes only when a dependency changed', () => {
    const { store } = setup();
    let n = 0;
    store.subscribe(() => n++);
    const inKit = (c: string) => c.startsWith('P');
    store.setDeps({ inKit });
    const after = n;
    store.setDeps({ inKit });
    expect(n).toBe(after);
  });
});
