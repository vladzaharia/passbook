import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BADGE_REASON_COPY, SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import type { BadgeResult, BadgeUi } from '../input/badge-flow.ts';
import type { InputClaims } from '../input/claim.ts';
import { overrideRefusal, useBadgeOverride } from './use-badge-override.ts';

const flow = vi.hoisted(() => ({
  ui: null as BadgeUi | null,
  cancel: vi.fn(),
  submitPin: vi.fn(),
}));
vi.mock('../input/badge-flow.ts', () => ({
  openBadgeFlow: (_deps: unknown, _purpose: unknown, ui: BadgeUi) => {
    flow.ui = ui;
    return { submitPin: flow.submitPin, cancel: flow.cancel, held: () => ({}) };
  },
}));

const request = { code: 'C1', actionId: 'guests', direction: 'in' } as never;
const SUMMARY = {
  action: '3 guest entries',
  amount: 3,
  max: 5,
  reason: null,
  holder: null,
  device: 'Front door',
};

function setup(act$ = vi.fn().mockResolvedValue({})) {
  const onDone = vi.fn();
  const api = { act: act$, undo: vi.fn() } as never;
  const h = renderHook(() =>
    useBadgeOverride({
      api,
      claims: {} as InputClaims,
      start: () => ({ kind: 'act', request }),
      onDone,
    }),
  );
  return { h, act$, onDone };
}

const settle = (r: BadgeResult) => act(() => flow.ui?.result(r));

beforeEach(() => {
  flow.ui = null;
  flow.cancel.mockClear();
  flow.submitPin.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('useBadgeOverride', () => {
  it('shows the server summary as soon as it arrives, then the PIN', () => {
    const { h } = setup();
    act(() => h.result.current.open());
    expect(h.result.current.view).toBe('listen');
    act(() => flow.ui?.step('listening', SUMMARY));
    expect(h.result.current.summary).toEqual(SUMMARY);
    expect(h.result.current.ms).toBe(120_000);
    act(() => flow.ui?.step('pin'));
    expect(h.result.current.view).toBe('pin');
  });

  it('redeems a grant by sending the held act with the override id', async () => {
    const { h, act$ } = setup();
    act(() => h.result.current.open());
    await settle({ kind: 'grant', overrideId: 'o1', expiresAt: 0 });
    expect(act$).toHaveBeenCalledWith({ ...(request as object), approval: { overrideId: 'o1' } });
    expect(h.result.current.view).toBe('approved');
    expect(h.result.current.approvedAt).not.toBeNull();
  });

  it('a refused redeem leaves its line on the dock', async () => {
    const { h } = setup(vi.fn().mockRejectedValue({ status: 403, code: 'APPROVAL_LEVEL' }));
    act(() => h.result.current.open());
    await settle({ kind: 'grant', overrideId: 'o1', expiresAt: 0 });
    expect(h.result.current.view).toBe('refused');
    expect(h.result.current.line?.text).toContain(BADGE_REASON_COPY.level_too_low.headline);
  });

  it('a wrong PIN shakes, then reopens with the wrong-PIN line', () => {
    vi.useFakeTimers();
    const { h } = setup();
    act(() => h.result.current.open());
    act(() => flow.ui?.result({ kind: 'refused', code: 'PIN_INVALID', status: 403 }));
    expect(h.result.current.shake).toBe(1);
    act(() => vi.advanceTimersByTime(500));
    expect(h.result.current.line).toEqual({ tone: 'bad', text: COPY.wrongPin });
  });

  it('done ends the hold', () => {
    const { h, onDone } = setup();
    act(() => h.result.current.done());
    expect(onDone).toHaveBeenCalledOnce();
    expect(h.result.current.view).toBe('idle');
  });

  it('close cancels the flow', () => {
    const { h } = setup();
    act(() => h.result.current.open());
    act(() => h.result.current.close());
    expect(flow.cancel).toHaveBeenCalled();
    expect(h.result.current.view).toBe('idle');
  });
});

describe('overrideRefusal', () => {
  it('a locked PIN and an unknown code have their own lines', () => {
    expect(overrideRefusal('PIN_LOCKED').text).toBe(COPY.pinLocked);
    expect(overrideRefusal('NOPE').tone).toBe('bad');
  });
});
