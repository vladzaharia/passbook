import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ScanState } from '../machine/types.ts';
import { createPracticeStore } from '../practice/store.ts';
import { noteApprover } from './approver.ts';
import {
  answerBetween,
  exitsBetween,
  HELD_MS,
  interruptBetween,
  usePracticeBridge,
} from './bridge.ts';

const st = (o: Record<string, unknown>) =>
  ({
    started: true,
    camera: 'live',
    loop: { s: 'ready' },
    recent: [],
    overlay: null,
    ...o,
  }) as unknown as ScanState;
const verdict = (since: number) => st({ loop: { s: 'verdict', since } });

describe('exitsBetween', () => {
  it('camera live once started', () => {
    expect(exitsBetween(st({ started: false }), st({}), 0)).toContain('camera_live');
  });
  it('verdict, then dismissed, held only after 3 s', () => {
    expect(exitsBetween(st({}), verdict(0), 0)).toContain('verdict');
    expect(exitsBetween(verdict(0), st({}), HELD_MS - 1)).not.toContain('held_3s');
    expect(exitsBetween(verdict(0), st({}), HELD_MS)).toEqual(['dismissed', 'held_3s']);
  });
  it('lookup closed', () => {
    expect(exitsBetween(st({ overlay: 'lookup' }), st({}), 0)).toContain('lookup_closed');
  });
});

describe('answerBetween', () => {
  const applying = st({ loop: { s: 'applying' } });
  it('Let in sends the draft: let_in', () => {
    expect(answerBetween(verdict(0), applying)).toBe('let_in');
  });
  it('anything else that clears the verdict is not_let_in', () => {
    expect(answerBetween(verdict(0), st({}))).toBe('not_let_in');
  });
  it('a new scan replacing the verdict is no answer', () => {
    expect(answerBetween(verdict(0), st({ loop: { s: 'checking' } }))).toBeNull();
  });
  it('null when no verdict closed', () => {
    expect(answerBetween(st({}), st({}))).toBeNull();
  });
});

describe('interruptBetween', () => {
  it('maps the panels and the approval request to the exit rules', () => {
    expect(interruptBetween(st({}), st({ block: 'staff' }))).toBe('switch_staff');
    expect(interruptBetween(st({}), st({ block: 'signed_out' }))).toBe('sign_in');
    expect(interruptBetween(st({}), st({ block: 'revoked' }))).toBe('session_ended');
    expect(interruptBetween(st({}), st({ loop: { s: 'paused', reason: 'idle' } }))).toBe(
      'session_ended',
    );
    expect(
      interruptBetween(
        st({}),
        st({
          loop: { s: 'verdict', since: 0, outcome: { kind: 'heads_up', reason: 'needs_approval' } },
        }),
      ),
    ).toBe('approval_request');
    expect(interruptBetween(st({}), st({}))).toBeNull();
  });
});

const outcome = (reason: string) => ({ kind: 'refused', reason });
const shown = (code: string, reason: string, since = 0) =>
  st({ loop: { s: 'verdict', since, input: { code }, outcome: outcome(reason) } });
const checking = (code: string) => st({ loop: { s: 'checking', input: { code } } });

function run(
  over: {
    mode?: 'test' | 'live';
    steps?: number;
    enabled?: boolean;
    onCall?: (offered: boolean) => void;
    round?: 'scanner' | 'approval';
  } = {},
) {
  const sent: unknown[] = [];
  const store = createPracticeStore({
    sync: { send: async (u) => void sent.push(u) },
    now: () => 1_000,
    mode: over.mode ?? 'test',
    inKit: (c) => c.startsWith('P'),
  });
  store.startRun({ round: over.round ?? 'scanner', run: 'round' });
  for (let i = 0; i < (over.steps ?? 0); i++) store.dispatch({ type: 'skip', now: 1_000 });
  const hook = renderHook(
    ({ s, staff }: { s: ScanState; staff?: string }) =>
      usePracticeBridge(
        store,
        s,
        () => 1_000 + HELD_MS,
        staff,
        over.enabled ?? true,
        over.onCall,
        (c) => c === 'P6',
      ),
    { initialProps: { s: st({}), staff: 'a' } as { s: ScanState; staff?: string } },
  );
  const go = (s: ScanState, staff = 'a') => hook.rerender({ s, staff });
  return { store, go, sent };
}

describe('the bridge over a run', () => {
  it('Red, then held, leaves Your call open', () => {
    const { store, go } = run({ steps: 4 });
    expect(store.getSnapshot().step?.id).toBe('scanner.red');
    go(checking('P2'));
    go({ ...shown('P2', 'voided', 0) } as ScanState);
    go(st({}));
    const snap = store.getSnapshot();
    expect(snap.step?.id).toBe('scanner.your_call');
    expect(snap.run.lastAnswer).toBeNull();
  });

  it('Let in through applying records let_in', () => {
    const { store, go } = run({ steps: 5 });
    go(checking('P3'));
    go(shown('P3', 'not_yet_valid'));
    go(st({ loop: { s: 'applying' } }));
    expect(store.getSnapshot().run.stepsDone).toContain('scanner.your_call');
    expect(store.getSnapshot().run.lastAnswer).toBe('let_in');
  });

  it('Done records not_let_in', () => {
    const { store, go } = run({ steps: 5 });
    go(checking('P3'));
    go(shown('P3', 'not_yet_valid'));
    go(st({}));
    expect(store.getSnapshot().run.lastAnswer).toBe('not_let_in');
  });

  it('reports that the Your call verdict offered no Let in', () => {
    const calls: boolean[] = [];
    const { go } = run({ steps: 5, onCall: (o) => calls.push(o) });
    go(checking('P3'));
    go(shown('P3', 'not_yet_valid'));
    expect(calls).toEqual([false]);
  });

  it('reports that the Your call verdict offered Let in', () => {
    const calls: boolean[] = [];
    const { go } = run({ steps: 5, onCall: (o) => calls.push(o) });
    go(checking('P3'));
    go(
      st({
        loop: {
          s: 'verdict',
          since: 0,
          input: { code: 'P3' },
          outcome: { kind: 'heads_up', reason: 'not_yet_valid', overridable: true, action: 'x' },
        },
      }),
    );
    expect(calls).toEqual([true]);
  });

  it('attaches nothing while disabled (a Live session)', () => {
    const { store, go } = run({ steps: 5, enabled: false });
    const before = store.getSnapshot();
    go(checking('P3'));
    go(shown('P3', 'not_yet_valid'));
    go(st({}), 'b');
    expect(store.getSnapshot()).toBe(before);
  });

  it('another verdict on the call step is not an answer', () => {
    const { store, go } = run({ steps: 5 });
    go(checking('P2'));
    go(shown('P2', 'voided'));
    go(st({}));
    expect(store.getSnapshot().run.lastAnswer).toBeNull();
    expect(store.getSnapshot().step?.id).toBe('scanner.your_call');
  });

  it('a Live session keeps the practice store idle', () => {
    const { store, go, sent } = run({ mode: 'live' });
    go(checking('P1'));
    go(shown('P1', 'voided'));
    go(st({}));
    expect(store.getSnapshot().run.status).not.toBe('running');
    expect(store.getSnapshot().run.stepsDone).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('a real scan mid-run ends the run and the verdict still shows its first-time note', () => {
    const { store, go } = run({ steps: 1 });
    go(checking('REAL-1'));
    expect(store.getSnapshot().endedBy).toBe('foreign_code');
    go(shown('REAL-1', 'not_yet_valid'));
    expect(store.getSnapshot().firstRealNote).toBe('not_yet_valid');
  });

  it('Switch staff ends the run', () => {
    const { store, go } = run({ steps: 1 });
    go(st({}), 'b');
    expect(store.getSnapshot().endedBy).toBe('switch_staff');
  });

  it('Sign in and a closed session end the run', () => {
    const a = run({ steps: 1 });
    a.go(st({ block: 'signed_out' }));
    expect(a.store.getSnapshot().endedBy).toBe('sign_in');
    const b = run({ steps: 1 });
    b.go(st({ block: 'revoked' }));
    expect(b.store.getSnapshot().endedBy).toBe('session_ended');
  });
});

describe('the bridge when the kit digest fails', () => {
  it('logs a stable code, and the scan still counts', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = createPracticeStore({
      sync: { send: async () => undefined },
      now: () => 1_000,
      mode: 'test',
      inKit: (c) => c.startsWith('P'),
    });
    store.startRun({ round: 'scanner', run: 'round' });
    const scanned = vi.spyOn(store, 'scanned');
    const prime = vi.fn(async () => {
      throw new TypeError('no crypto');
    });
    const hook = renderHook(
      ({ s }: { s: ScanState }) =>
        usePracticeBridge(store, s, () => 1_000, 'a', true, undefined, undefined, undefined, prime),
      { initialProps: { s: st({}) } },
    );
    hook.rerender({ s: checking('P1') });
    await vi.waitFor(() => expect(scanned).toHaveBeenCalledWith('P1'));
    expect(log).toHaveBeenCalledWith('scan.practice_prime_failed', { error: 'TypeError' });
    log.mockRestore();
  });
});

describe('approval practice: whose PIN counts', () => {
  const held = (code: string) => shown(code, 'needs_approval');
  const sentPin = st({ loop: { s: 'applying', retry: { pin: true }, input: { code: 'P6' } } });
  const okVerdict = st({
    loop: { s: 'verdict', since: 0, input: { code: 'P6' }, outcome: { kind: 'ok' } },
  });
  const pinStep = () => run({ steps: 1, round: 'approval' });

  it('the trainee approving as themselves ticks approved', () => {
    const { store, go } = pinStep();
    expect(store.getSnapshot().step?.id).toBe('approval.pin');
    go(checking('P6'));
    go(held('P6'));
    noteApprover('a');
    go(sentPin);
    go(okVerdict);
    expect(store.getSnapshot().run.stepsDone).toContain('approval.pin');
  });

  it('a real manager approving on the trainee device does not', () => {
    const { store, go } = pinStep();
    go(checking('P6'));
    go(held('P6'));
    noteApprover('m');
    go(sentPin);
    go(okVerdict);
    expect(store.getSnapshot().step?.id).toBe('approval.pin');
    expect(store.getSnapshot().run.stepsDone).not.toContain('approval.pin');
  });

  it('a manager code (no staff id) does not either', () => {
    const { store, go } = pinStep();
    go(checking('P6'));
    go(held('P6'));
    noteApprover(undefined);
    go(sentPin);
    go(okVerdict);
    expect(store.getSnapshot().step?.id).toBe('approval.pin');
  });

  it("Casey's held verdict is the exercise; another approval request ends the run", () => {
    const own = pinStep();
    own.go(checking('P6'));
    own.go(held('P6'));
    expect(own.store.getSnapshot().run.status).toBe('running');
    const other = pinStep();
    other.go(checking('P2'));
    other.go(held('P2'));
    expect(other.store.getSnapshot().endedBy).toBe('approval_request');
  });

  it('the turn counts only Casey: another code checked in is no decision', () => {
    const { store, go } = run({ steps: 4, round: 'approval' });
    expect(store.getSnapshot().step?.id).toBe('approval.your_turn');
    go(checking('P1'));
    go(st({ loop: { s: 'ready' }, recent: [{ outcome: { kind: 'ok' } }] }));
    expect(store.getSnapshot().step?.id).toBe('approval.your_turn');
    go(checking('P6'));
    go(
      st({
        loop: { s: 'ready' },
        recent: [{ outcome: { kind: 'ok' } }, { outcome: { kind: 'ok' } }],
      }),
    );
    expect(store.getSnapshot().run.status).toBe('finished');
  });
});
