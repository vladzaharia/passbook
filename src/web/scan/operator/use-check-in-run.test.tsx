import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fixtureOutcome } from '../machine/fixture-data.test-support.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import { useCheckInRun } from './use-check-in-run.ts';

const action = {
  id: 'in',
  label: 'Check in',
  kind: 'check_in',
  available: true,
  lock: null,
  reason: null,
  amount: null,
  confirm: false,
  confirmAbove: null,
  cooldownRemainingMs: null,
  armable: null,
  rewardLabel: null,
};
const outcome = () =>
  fixtureOutcome('ready', 'choose', {
    card: { ...fixtureOutcome('ready').card, actions: [action] } as never,
  });

function setup(touch = false) {
  const checkIn = vi.fn();
  const hook = renderHook(() =>
    useCheckInRun({ checkIn } as unknown as ScanRuntime, { current: touch }),
  );
  return { checkIn, run: hook.result };
}

describe('the one-tap check in run', () => {
  it('takes one run per pass while its read is pending', () => {
    const { run } = setup();
    expect(run.current.begin('p1', false)).toBe(true);
    expect(run.current.pending()).toBe(true);
    expect(run.current.begin('p1', false)).toBe(false);
    expect(run.current.begin('p2', false)).toBe(true);
  });

  it('checks in once on the read, and refuses the same pass again until the query changes', () => {
    const { run, checkIn } = setup();
    run.current.begin('p1', false);
    act(() => run.current.resolved('p1', outcome()));
    act(() => run.current.resolved('p1', outcome()));
    expect(checkIn).toHaveBeenCalledTimes(1);
    expect(run.current.pending()).toBe(false);
    expect(run.current.begin('p1', false)).toBe(false);
    run.current.reset();
    expect(run.current.begin('p1', false)).toBe(true);
  });

  it('refuses a run while the machine is busy, and a plain open cancels a waiting one', () => {
    const { run, checkIn } = setup();
    expect(run.current.begin('p1', true)).toBe(false);
    run.current.begin('p1', false);
    run.current.cancel();
    act(() => run.current.resolved('p1', outcome()));
    expect(checkIn).not.toHaveBeenCalled();
  });

  it('touch never moves focus after the check in, which would raise the keyboard', () => {
    const frame = vi.spyOn(window, 'requestAnimationFrame');
    const { run, checkIn } = setup(true);
    run.current.begin('p1', false);
    act(() => run.current.resolved('p1', outcome()));
    expect(checkIn).toHaveBeenCalledTimes(1);
    expect(frame).not.toHaveBeenCalled();
  });
});
