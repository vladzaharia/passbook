import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import type { SessionResponse } from '@/shared/contracts/session.ts';
import { isStepUpMessage } from '@/shared/step-up-window.ts';
import {
  dismissStepUp,
  requestStepUp,
  setStepUpPhase,
  setStepUpSession,
  stepUpState,
} from './step-up.ts';
import { stepUpExit } from './step-up-exit.ts';
import {
  consumeStepUpReturn,
  setStepUpNativeBridge,
  startStepUpSignIn,
  stepUpWindowDeps,
} from './step-up-window.ts';

const ATTEMPT = 'AAAAAAAAAAAAAAAAAAAAAA';
const T0 = 5_000_000;

class FakeChannel {
  static last: FakeChannel | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  closed = false;
  constructor() {
    FakeChannel.last = this;
  }
  close() {
    this.closed = true;
  }
  emit(data: unknown, origin = window.location.origin) {
    this.onmessage?.({ data, origin } as MessageEvent);
  }
}

let current: SessionResponse;
const authed = (id: string, authTime: number | null): SessionResponse => ({
  authenticated: true,
  user: { id, name: null, primaryEmail: null },
  roles: [],
  csrfToken: 'c',
  amr: 'oidc',
  authTime,
  expiresAt: T0 + 1e9,
});
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
let open: Mock<(href: string) => Window | null>;
let go: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  current = authed('u1', T0 - 3_600_000);
  FakeChannel.last = null;
  open = vi.fn<(href: string) => Window | null>(() => ({}) as Window);
  vi.spyOn(stepUpWindowDeps, 'open').mockImplementation(open);
  vi.spyOn(stepUpWindowDeps, 'channel').mockImplementation(
    () => new FakeChannel() as unknown as BroadcastChannel,
  );
  vi.spyOn(stepUpWindowDeps, 'now').mockReturnValue(T0);
  vi.spyOn(stepUpWindowDeps, 'newAttempt').mockReturnValue(ATTEMPT);
  go = vi.spyOn(stepUpExit, 'go').mockImplementation(() => {});
  setStepUpSession({ read: () => current, refetch: async () => current });
  sessionStorage.clear();
});

afterEach(() => {
  dismissStepUp();
  setStepUpSession(null);
  setStepUpNativeBridge(null);
  vi.restoreAllMocks();
});

const ask = () => {
  requestStepUp({ signInUrl: '/auth/oidc/start?prompt=login&max_age=0' });
  startStepUpSignIn();
};
const done = { type: 'step-up', a: ATTEMPT, outcome: 'done' };

describe('step-up window', () => {
  it('opens the sign-in window returning to the done page and waits', () => {
    ask();
    const href = new URL(String(open.mock.calls[0]?.[0]), 'http://h');
    expect(href.pathname).toBe('/auth/oidc/start');
    expect(href.searchParams.get('next')).toBe(`/auth/step-up/done?a=${ATTEMPT}`);
    expect(stepUpState()).toMatchObject({ phase: 'waiting', attempt: ATTEMPT });
    expect(go).not.toHaveBeenCalled();
  });

  it('confirms only when the refetch shows the same user and a fresh sign-in', async () => {
    ask();
    current = authed('u1', T0 + 1000);
    FakeChannel.last?.emit(done);
    await flush();
    expect(stepUpState().phase).toBe('confirmed');
    expect(FakeChannel.last?.closed).toBe(true);
  });

  it('refuses a different user and a stale authTime however the message reads', async () => {
    ask();
    current = authed('u2', T0 + 1000);
    FakeChannel.last?.emit(done);
    await flush();
    expect(stepUpState().phase).toBe('wrong_account');

    current = authed('u1', T0 - 3_600_000);
    FakeChannel.last?.emit(done);
    await flush();
    expect(stepUpState().phase).toBe('not_confirmed');
  });

  it('ignores another attempt, another origin and a malformed message', async () => {
    ask();
    current = authed('u1', T0 + 1000);
    const ch = FakeChannel.last as FakeChannel;
    ch.emit({ ...done, a: 'BBBBBBBBBBBBBBBBBBBBBB' });
    ch.emit(done, 'https://evil.example');
    ch.emit({ type: 'step-up', a: ATTEMPT, outcome: 'root' });
    ch.emit('done');
    ch.emit(null);
    await flush();
    expect(stepUpState().phase).toBe('waiting');
  });

  it('a message alone proves nothing: not_fresh and wrong_account only change the dialog', async () => {
    ask();
    FakeChannel.last?.emit({ ...done, outcome: 'not_fresh' });
    expect(stepUpState().phase).toBe('not_confirmed');
    FakeChannel.last?.emit({ ...done, outcome: 'wrong_account' });
    expect(stepUpState().phase).toBe('wrong_account');
  });

  it('a focus check confirms a finished sign-in but keeps waiting otherwise', async () => {
    ask();
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(stepUpState().phase).toBe('waiting');
    current = authed('u1', T0 + 1);
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(stepUpState().phase).toBe('confirmed');
  });

  it('a failed refetch says failed', async () => {
    setStepUpSession({
      read: () => current,
      refetch: async () => {
        throw new Error('network');
      },
    });
    ask();
    FakeChannel.last?.emit(done);
    await flush();
    expect(stepUpState().phase).toBe('failed');
  });

  it('stops listening once dismissed', async () => {
    ask();
    const ch = FakeChannel.last as FakeChannel;
    dismissStepUp();
    expect(ch.closed).toBe(true);
    current = authed('u1', T0 + 1);
    ch.emit(done);
    await flush();
    expect(stepUpState().phase).toBe('idle');
  });

  it('a blocked window redirects, with the draft and the return flag kept', () => {
    open.mockReturnValue(null);
    document.body.innerHTML = '<input data-draft name="label" value="kept" />';
    ask();
    expect(go).toHaveBeenCalledTimes(1);
    const href = new URL(String(go.mock.calls[0]?.[0]), 'http://h');
    expect(href.pathname).toBe('/auth/oidc/start');
    expect(href.searchParams.get('next')).toBe('/');
    expect(sessionStorage.getItem('passbook:step-up:/')).toContain('kept');
    expect(FakeChannel.last).toBeNull();
    expect(consumeStepUpReturn()).toBe(true);
    expect(consumeStepUpReturn()).toBe(false);
    document.body.innerHTML = '';
  });

  it('hands the native shell the page to return to, not the done page', () => {
    const signIn = vi.fn();
    setStepUpNativeBridge({ signIn });
    ask();
    expect(open).not.toHaveBeenCalled();
    expect(signIn).toHaveBeenCalledWith('/');
  });

  it('uses the break-glass start from a refused URL list only when allowed', () => {
    requestStepUp({ signInUrl: '//evil.example/x' });
    startStepUpSignIn();
    expect(new URL(String(open.mock.calls[0]?.[0]), 'http://h').pathname).toBe('/auth/oidc/start');
    setStepUpPhase('failed');
  });
});

describe('step-up message shape', () => {
  it('accepts exactly the three outcomes with a 22-character attempt', () => {
    expect(isStepUpMessage(done)).toBe(true);
    expect(isStepUpMessage({ ...done, outcome: 'not_fresh' })).toBe(true);
    expect(isStepUpMessage({ ...done, a: 'short' })).toBe(false);
    expect(isStepUpMessage({ ...done, extra: 1, type: 'other' })).toBe(false);
  });
});
