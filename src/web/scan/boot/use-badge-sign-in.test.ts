import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { BadgeResult, BadgeStep } from '../input/badge-flow.ts';
import type { InputClaims } from '../input/claim.ts';
import { refusalLine, SHAKE_MS, useBadgeSignIn } from './use-badge-sign-in.ts';

interface FlowUi {
  step(step: BadgeStep, summary?: unknown, until?: number): void;
  result(result: BadgeResult): void;
}
const flows = vi.hoisted(() => ({ ui: [] as FlowUi[] }));
vi.mock('../input/badge-flow.ts', () => ({
  openBadgeFlow: (_deps: unknown, _intent: unknown, ui: FlowUi) => {
    flows.ui.push(ui);
    return { cancel: vi.fn(), submitPin: vi.fn() };
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => {
  vi.useRealTimers();
  flows.ui = [];
});

const last = () => flows.ui[flows.ui.length - 1] as FlowUi;
function mount() {
  return renderHook(() =>
    useBadgeSignIn(
      {} as ScanApi,
      {} as InputClaims,
      vi.fn(async () => {}),
    ),
  );
}

describe('refusalLine', () => {
  it('a used code is a gold line (D12)', () => {
    expect(refusalLine('BADGE_CODE_USED')).toEqual({ tone: 'warn', text: COPY.codeUsed });
  });

  it('a wrong PIN is red', () => {
    expect(refusalLine('PIN_INVALID')).toEqual({ tone: 'bad', text: COPY.wrongPin });
  });

  it('anything else, an expired rolling code included, ends on the stage', () => {
    expect(refusalLine('PIN_LOCKED')).toBeNull();
    expect(refusalLine('BADGE_NOT_ACCEPTED')).toBeNull();
  });
});

describe('useBadgeSignIn', () => {
  it('passes the flow deadline to the PIN tray', () => {
    const h = mount();
    act(() => h.result.current.open());
    act(() => last().step('pin', undefined, 1_042_000));
    expect(h.result.current.view).toBe('pin');
    expect(h.result.current.until).toBe(1_042_000);
  });

  it('a lock lasts retryAfter, then returns to the sheet', () => {
    const h = mount();
    act(() => h.result.current.open());
    act(() =>
      last().result({ kind: 'refused', code: 'PIN_LOCKED', status: 423, retryAfterMs: 5000 }),
    );
    expect(h.result.current.view).toBe('locked');
    expect(h.result.current.lockUntil).toBe(1_005_000);
    act(() => vi.advanceTimersByTime(4999));
    expect(h.result.current.view).toBe('locked');
    act(() => vi.advanceTimersByTime(1));
    expect(h.result.current.view).toBe('choose');
  });

  it('a lock without retryAfter lasts a minute', () => {
    const h = mount();
    act(() => h.result.current.open());
    act(() => last().result({ kind: 'refused', code: 'RATE_LIMITED', status: 429 }));
    expect(h.result.current.lockUntil).toBe(1_060_000);
  });

  it('a wrong PIN shakes, reopens listening with a red line; reopening the tray clears the shake', () => {
    const h = mount();
    act(() => h.result.current.open());
    act(() => last().result({ kind: 'refused', code: 'PIN_INVALID', status: 422 }));
    expect(h.result.current.shake).toBe(1);
    act(() => vi.advanceTimersByTime(SHAKE_MS));
    expect(h.result.current.view).toBe('listen');
    expect(h.result.current.line?.text).toBe(COPY.wrongPin);
    act(() => h.result.current.close());
    act(() => h.result.current.open());
    expect(h.result.current.shake).toBe(0);
  });

  it('a camera that cannot open goes to Name and PIN, or refuses without it', () => {
    const h = mount();
    const toName = vi.fn();
    act(() => h.result.current.open());
    act(() => h.result.current.cameraLost(toName));
    expect(toName).toHaveBeenCalledTimes(1);
    act(() => h.result.current.cameraLost(undefined));
    expect(h.result.current.view).toBe('refused');
  });
});
