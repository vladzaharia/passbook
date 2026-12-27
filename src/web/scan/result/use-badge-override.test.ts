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
  const h = renderHook(
    ({ holdKey }: { holdKey: string | null }) =>
      useBadgeOverride({
        api,
        claims: {} as InputClaims,
        holdKey,
        start: () => ({ kind: 'act', request }),
        onDone,
      }),
    { initialProps: { holdKey: 'scan-1' as string | null } },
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
    act(() => flow.ui?.step('listening', SUMMARY, 77_000));
    expect(h.result.current.summary).toEqual(SUMMARY);
    expect(h.result.current.until).toBe(77_000);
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

  it('arms only the canonical profile action and never redeems an act or undo', async () => {
    const act$ = vi.fn();
    const undo = vi.fn();
    const onProfileGrant = vi.fn();
    const { result } = renderHook(() =>
      useBadgeOverride({
        api: { act: act$, undo } as never,
        claims: {} as InputClaims,
        holdKey: 'review-1',
        start: () => ({ kind: 'profile', request: { attemptId: 'a', idempotencyKey: 'k' } }),
        onProfileGrant,
        onDone: vi.fn(),
      }),
    );
    act(() => result.current.open());
    act(() => flow.ui?.step('listening', { ...SUMMARY, profileActionId: 'check_in' }, 77_000));
    await settle({ kind: 'grant', overrideId: 'o1', expiresAt: 50_000 });
    expect(onProfileGrant).toHaveBeenCalledWith({
      overrideId: 'o1',
      expiresAt: 50_000,
      actionId: 'check_in',
    });
    expect(act$).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
  });

  it('refuses a profile grant if the server omitted its canonical action', async () => {
    const onProfileGrant = vi.fn();
    const { result } = renderHook(() =>
      useBadgeOverride({
        api: {} as never,
        claims: {} as InputClaims,
        holdKey: 'review-1',
        start: () => ({ kind: 'profile', request: { attemptId: 'a', idempotencyKey: 'k' } }),
        onProfileGrant,
        onDone: vi.fn(),
      }),
    );
    act(() => result.current.open());
    act(() => flow.ui?.step('listening', SUMMARY, 77_000));
    await settle({ kind: 'grant', overrideId: 'o1', expiresAt: 50_000 });
    expect(onProfileGrant).not.toHaveBeenCalled();
    expect(result.current.view).toBe('refused');
  });

  it('a refused redeem leaves its line on the dock', async () => {
    const { h } = setup(vi.fn().mockRejectedValue({ status: 403, code: 'APPROVAL_LEVEL' }));
    act(() => h.result.current.open());
    await settle({ kind: 'grant', overrideId: 'o1', expiresAt: 0 });
    expect(h.result.current.view).toBe('refused');
    expect(h.result.current.line?.text).toContain(BADGE_REASON_COPY.level_too_low.headline);
  });

  it('a wrong PIN keeps the override and its summary, and clears only the PIN', () => {
    const { h } = setup();
    act(() => h.result.current.open());
    act(() => flow.ui?.step('listening', SUMMARY, 77_000));
    act(() => flow.ui?.step('pin', undefined, 50_000));
    flow.cancel.mockClear();
    act(() => flow.ui?.notice?.('wrong_pin'));
    expect(h.result.current.shake).toBe(1);
    expect(h.result.current.view).toBe('pin');
    expect(h.result.current.summary).toEqual(SUMMARY);
    expect(h.result.current.armed).toBe(true);
    expect(h.result.current.line).toEqual({ tone: 'bad', text: COPY.wrongPin });
    expect(flow.cancel).not.toHaveBeenCalled();
  });

  it('the keypad is armed only while a flow is open', async () => {
    const { h } = setup();
    expect(h.result.current.armed).toBe(false);
    act(() => h.result.current.open());
    expect(h.result.current.armed).toBe(true);
    await settle({ kind: 'network' });
    expect(h.result.current.armed).toBe(false);
  });

  it('a timeout closes the override', async () => {
    const { h } = setup();
    act(() => h.result.current.open());
    act(() => flow.ui?.step('listening', SUMMARY, 77_000));
    await settle({ kind: 'timeout' });
    expect(h.result.current.view).toBe('idle');
    expect(h.result.current.armed).toBe(false);
  });

  it('does not open without a hold', () => {
    const { h } = setup();
    h.rerender({ holdKey: null });
    act(() => h.result.current.open());
    expect(flow.ui).toBeNull();
    expect(h.result.current.view).toBe('idle');
  });

  it.each([
    ['the hold changes', 'scan-2'],
    ['the hold ends (offline, badges off, verdict gone)', null],
  ])('closes the override when %s, and a door read no longer reaches it', async (_n, next) => {
    const { h, act$ } = setup();
    act(() => h.result.current.open());
    act(() => flow.ui?.step('listening', SUMMARY, 77_000));
    flow.cancel.mockClear();
    const stale = flow.ui;
    h.rerender({ holdKey: next });
    expect(flow.cancel).toHaveBeenCalledOnce();
    expect(h.result.current.view).toBe('idle');
    expect(h.result.current.summary).toBe(SUMMARY);
    // A grant that still arrives for the old hold is not redeemed against the new one.
    await act(async () => stale?.result({ kind: 'grant', overrideId: 'o1', expiresAt: 0 }));
    expect(act$).not.toHaveBeenCalled();
    expect(h.result.current.view).toBe('idle');
  });

  it('refuses to redeem when the hold changed before the effect ran', async () => {
    const { h, act$ } = setup();
    act(() => h.result.current.open());
    const stale = flow.ui;
    h.rerender({ holdKey: 'scan-2' });
    await act(async () => stale?.result({ kind: 'grant', overrideId: 'o1', expiresAt: 0 }));
    expect(act$).not.toHaveBeenCalled();
  });

  it('cancels an open flow on unmount', () => {
    const { h } = setup();
    act(() => h.result.current.open());
    flow.cancel.mockClear();
    h.unmount();
    expect(flow.cancel).toHaveBeenCalledOnce();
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
