import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionResponse } from '@/shared/contracts/session.ts';
import { STEP_UP_SECONDS } from '@/shared/sign-in.ts';
import {
  dismissStepUp,
  ELEVATION_WINDOW_MS,
  elevationEndsAt,
  elevationLeftMs,
  formatCountdown,
  isFreshSession,
  pendingStepUp,
  requestStepUp,
  runFresh,
  runStepUpRetry,
  STEP_UP_MARGIN_MS,
  setStepUpPhase,
  setStepUpSession,
  stepUpState,
} from './step-up.ts';

const NOW = 10_000_000;
const session = (
  authTime: number | null,
  amr: 'oidc' | 'breakglass' = 'oidc',
): SessionResponse => ({
  authenticated: true,
  user: { id: 'u1', name: null, primaryEmail: null },
  roles: ['admin'],
  csrfToken: 'c',
  amr,
  authTime,
  expiresAt: NOW + 1e9,
});
const use = (s: SessionResponse | undefined) =>
  setStepUpSession({ read: () => s, refetch: async () => s as SessionResponse });

afterEach(() => {
  dismissStepUp();
  setStepUpSession(null);
});

describe('step-up store', () => {
  it('moves through the states and keeps what the caller registered', () => {
    const run = vi.fn();
    requestStepUp({
      signInUrl: '/auth/oidc/start',
      label: 'Rotating',
      retry: { label: 'Rotate', run },
    });
    expect(stepUpState()).toMatchObject({ phase: 'asked', label: 'Rotating' });
    expect(pendingStepUp()).toBe('/auth/oidc/start');
    setStepUpPhase('waiting', 'a'.repeat(22));
    expect(stepUpState()).toMatchObject({
      phase: 'waiting',
      attempt: 'a'.repeat(22),
      label: 'Rotating',
    });
    for (const phase of ['not_confirmed', 'wrong_account', 'failed', 'confirmed'] as const) {
      setStepUpPhase(phase);
      expect(stepUpState().phase).toBe(phase);
      expect(stepUpState().retry?.label).toBe('Rotate');
    }
    dismissStepUp();
    expect(stepUpState().phase).toBe('idle');
    expect(pendingStepUp()).toBeNull();
    setStepUpPhase('confirmed');
    expect(stepUpState().phase).toBe('idle');
  });

  it('ignores late refusals while waiting and a bare string is the sign-in URL', () => {
    requestStepUp('/auth/step-up?next=x');
    expect(pendingStepUp()).toBe('/auth/step-up?next=x');
    setStepUpPhase('waiting', 'a'.repeat(22));
    requestStepUp('/other');
    expect(stepUpState()).toMatchObject({ phase: 'waiting', signInUrl: '/auth/step-up?next=x' });
  });

  it('keeps the first retry and its label while asked', async () => {
    const first = vi.fn();
    const second = vi.fn();
    requestStepUp({ label: 'First', retry: { label: 'Do first', run: first } });
    requestStepUp({ label: 'Second', retry: { label: 'Do second', run: second } });
    expect(stepUpState()).toMatchObject({ label: 'First', retry: { label: 'Do first' } });
    setStepUpPhase('confirmed');
    await runStepUpRetry();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('runs the retry only on the click, once, and only from Confirmed', async () => {
    const run = vi.fn();
    requestStepUp({ retry: { label: 'Apply', run } });
    setStepUpPhase('waiting', 'a'.repeat(22));
    setStepUpPhase('confirmed');
    expect(run).not.toHaveBeenCalled();
    await runStepUpRetry();
    await runStepUpRetry();
    expect(run).toHaveBeenCalledTimes(1);
    expect(stepUpState().phase).toBe('idle');
    requestStepUp({ retry: { label: 'Apply', run } });
    await runStepUpRetry();
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('runFresh', () => {
  it('runs a fresh session and asks for a stale one, with run as the retry', async () => {
    use(session(NOW - 60_000));
    const run = vi.fn(async () => 'ok');
    expect(await runFresh(run, { label: 'Sending', now: () => NOW })).toBe('ok');
    expect(stepUpState().phase).toBe('idle');

    use(session(NOW - 11 * 60_000));
    expect(
      await runFresh(run, { label: 'Sending', retryLabel: 'Send', now: () => NOW }),
    ).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);
    expect(stepUpState()).toMatchObject({
      phase: 'asked',
      label: 'Sending',
      retry: { label: 'Send' },
    });
    setStepUpPhase('confirmed');
    await runStepUpRetry();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('applies the 60 s margin and treats a missing authTime as stale', () => {
    const edge = 600_000 - 60_000;
    expect(isFreshSession(session(NOW - edge + 1), NOW)).toBe(true);
    expect(isFreshSession(session(NOW - edge), NOW)).toBe(false);
    expect(isFreshSession(session(null), NOW)).toBe(false);
    expect(isFreshSession(undefined, NOW)).toBe(false);
  });

  it('asks break-glass sessions at the break-glass start, and runs when it cannot know', async () => {
    use(session(1, 'breakglass'));
    await runFresh(vi.fn(), { now: () => NOW });
    expect(pendingStepUp()).toBe('/auth/breakglass');
    dismissStepUp();
    use(undefined);
    const run = vi.fn();
    await runFresh(run);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('elevation window', () => {
  it('counts the shared window from the last proven sign-in', () => {
    const ends = elevationEndsAt(session(1_000));
    expect(ends).toBe(1_000 + ELEVATION_WINDOW_MS);
    expect(ELEVATION_WINDOW_MS).toBe(STEP_UP_SECONDS * 1000 - STEP_UP_MARGIN_MS);
    expect(elevationLeftMs(session(1_000), 1_000 + 60_000)).toBe(ELEVATION_WINDOW_MS - 60_000);
    // A client clock behind the server cannot overshoot the window.
    expect(elevationLeftMs(session(1_000), 0)).toBe(ELEVATION_WINDOW_MS);
  });

  it('is zero once lapsed, without a sign-in time, or signed out', () => {
    expect(elevationLeftMs(session(1_000), 1_000 + ELEVATION_WINDOW_MS + 1)).toBe(0);
    expect(elevationLeftMs(session(null), 5)).toBe(0);
    expect(elevationLeftMs(undefined, 5)).toBe(0);
    expect(elevationEndsAt({ authenticated: false } as never)).toBeNull();
  });

  it('formats m:ss, rounding up', () => {
    expect(formatCountdown(600_000)).toBe('10:00');
    expect(formatCountdown(59_001)).toBe('1:00');
    expect(formatCountdown(1)).toBe('0:01');
    expect(formatCountdown(0)).toBe('0:00');
  });
});
