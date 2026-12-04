import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import type { BadgeUi } from '../input/badge-flow.ts';
import type { InputClaims } from '../input/claim.ts';
import { useBadgeStepUp } from './use-badge-step-up.ts';

const flow = vi.hoisted(() => ({
  ui: null as BadgeUi | null,
  purpose: null as unknown,
  cancel: vi.fn(),
  submitPin: vi.fn(),
}));
vi.mock('../input/badge-flow.ts', () => ({
  openBadgeFlow: (_deps: unknown, purpose: unknown, ui: BadgeUi) => {
    flow.ui = ui;
    flow.purpose = purpose;
    return { submitPin: flow.submitPin, cancel: flow.cancel, held: () => ({}) };
  },
}));

function setup(hasBadge: boolean) {
  const onSession = vi.fn();
  const h = renderHook(() =>
    useBadgeStepUp({ api: {} as never, claims: {} as InputClaims, hasBadge, onSession }),
  );
  return { h, onSession };
}

beforeEach(() => {
  flow.ui = null;
  flow.cancel.mockClear();
  flow.submitPin.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('useBadgeStepUp', () => {
  it('with a badge in the session, opens on the PIN alone', () => {
    const { h } = setup(true);
    act(() => h.result.current.open());
    expect(flow.purpose).toEqual({ kind: 'step_up' });
    expect(h.result.current.view).toBe('pin');
    h.result.current.submitPin('123456');
    expect(flow.submitPin).toHaveBeenCalledWith('123456');
  });

  it('without one, listens for the badge first', () => {
    const { h } = setup(false);
    act(() => h.result.current.open());
    expect(h.result.current.view).toBe('listen');
    act(() => flow.ui?.step('pin'));
    expect(h.result.current.view).toBe('pin');
  });

  it('hands the raised session over and closes', () => {
    const { h, onSession } = setup(true);
    act(() => h.result.current.open());
    const session = { staff: null } as unknown as ScanSession;
    act(() => flow.ui?.result({ kind: 'session', session }));
    expect(onSession).toHaveBeenCalledWith(session);
    expect(h.result.current.view).toBe('idle');
  });

  it('a wrong PIN shakes, keeps the PIN step and shows the wrong-PIN line', () => {
    const { h } = setup(true);
    act(() => h.result.current.open());
    flow.cancel.mockClear();
    act(() => flow.ui?.notice?.('wrong_pin'));
    expect(h.result.current.shake).toBe(1);
    expect(h.result.current.view).toBe('pin');
    expect(h.result.current.armed).toBe(true);
    expect(h.result.current.line).toEqual({ tone: 'bad', text: COPY.wrongPin });
    expect(flow.cancel).not.toHaveBeenCalled();
  });

  it('is armed only while a flow is open', () => {
    const { h } = setup(true);
    expect(h.result.current.armed).toBe(false);
    act(() => h.result.current.open());
    expect(h.result.current.armed).toBe(true);
    act(() => flow.ui?.result({ kind: 'network' }));
    expect(h.result.current.armed).toBe(false);
  });

  it('no connection leaves a line', () => {
    const { h } = setup(true);
    act(() => h.result.current.open());
    act(() => flow.ui?.result({ kind: 'network' }));
    expect(h.result.current.line?.text).toBe(COPY.needsConnection);
  });
});
