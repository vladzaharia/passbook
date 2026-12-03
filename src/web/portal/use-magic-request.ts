import { useCallback, useMemo, useRef, useState } from 'react';
import type { z } from 'zod';
import { OkSchema } from '@/shared/contracts/common.ts';
import type { MagicLinkRequestSchema } from '@/shared/contracts/session.ts';
import { api } from '../lib/api.ts';
import { isStandalone } from './device.ts';

/** How long an early submit waits for the Turnstile token. */
export const CHALLENGE_WAIT_MS = 10_000;

export const CHALLENGE_FAILED = 'Could not verify this browser. Reload and try again.';

export type SendResult =
  | { ok: true }
  | { ok: false; challenge: true }
  | { ok: false; error: unknown };

type Waiter = (token: string | null) => void;

/**
 * Turnstile tokens for the sign-in request and resends. Tokens are single use: taking one resets
 * the widget for the next. An early submit waits for the token (up to 10 s) instead of failing.
 * A failed check says nothing until a submit needs it: the page loads quiet.
 */
export function useChallenge() {
  const token = useRef<string | null>(null);
  const waiters = useRef(new Set<Waiter>());
  const [resetKey, setResetKey] = useState(0);
  const failed = useRef(false);

  const settle = useCallback((value: string | null) => {
    for (const wait of waiters.current) wait(value);
    waiters.current.clear();
  }, []);
  const onToken = useCallback(
    (value: string | null) => {
      token.current = value;
      if (value) {
        failed.current = false;
        if (waiters.current.size) {
          token.current = null;
          setResetKey((k) => k + 1);
          settle(value);
        }
      }
    },
    [settle],
  );
  const onError = useCallback(() => {
    failed.current = true;
    settle(null);
  }, [settle]);

  /** The current token (and a fresh challenge behind it), or null when none is ready. */
  const takeNow = useCallback((): string | null => {
    const value = token.current;
    if (!value) return null;
    token.current = null;
    setResetKey((k) => k + 1);
    return value;
  }, []);
  const wait = useCallback(
    (ms: number) =>
      new Promise<string | null>((resolve) => {
        // The widget gave up earlier: a submit is the visitor's retry, so it gets a fresh challenge.
        if (failed.current) {
          failed.current = false;
          setResetKey((k) => k + 1);
        }
        const done: Waiter = (value) => {
          clearTimeout(timer);
          waiters.current.delete(done);
          resolve(value);
        };
        const timer = setTimeout(() => done(null), ms);
        waiters.current.add(done);
      }),
    [],
  );
  return { resetKey, onToken, onError, takeNow, wait };
}

export type TokenRun<T> =
  | { ok: true; value: T }
  | { ok: false; challenge: true }
  | { ok: false; error: unknown };

/**
 * Runs a request behind one challenge token. `phase` is 'checking' while an early submit waits
 * for Turnstile and 'sending' while the request runs.
 */
export function useTokenRun(challenge: ReturnType<typeof useChallenge>) {
  const [phase, setPhase] = useState<'idle' | 'checking' | 'sending'>('idle');
  const { takeNow, wait } = challenge;
  const run = useCallback(
    async <T>(request: (token: string) => Promise<T>): Promise<TokenRun<T>> => {
      let token = takeNow();
      if (!token) {
        setPhase('checking');
        token = await wait(CHALLENGE_WAIT_MS);
      }
      if (!token) {
        setPhase('idle');
        return { ok: false, challenge: true };
      }
      setPhase('sending');
      try {
        return { ok: true, value: await request(token) };
      } catch (error) {
        return { ok: false, error };
      } finally {
        setPhase('idle');
      }
    },
    [takeNow, wait],
  );
  return { phase, run };
}

/** POST /auth/magic/request with a token; the email leads with the code in an installed app. */
export function postMagicRequest(email: string, token: string, next: string | null) {
  const body: z.input<typeof MagicLinkRequestSchema> = {
    email,
    turnstileToken: token,
    ...(next ? { next } : {}),
    // The email leads with the code too: a link would open the browser, not the app.
    ...(isStandalone() ? { prefer: 'code' } : {}),
  };
  return api.post('/auth/magic/request', OkSchema, body);
}

/** POST /auth/magic/request behind the challenge. */
export function useMagicRequest(next: string | null) {
  const challenge = useChallenge();
  const { phase, run } = useTokenRun(challenge);
  const send = useCallback(
    async (email: string): Promise<SendResult> => {
      const result = await run((token) => postMagicRequest(email, token, next));
      return result.ok ? { ok: true } : result;
    },
    [run, next],
  );
  const { resetKey, onToken, onError } = challenge;
  const widget = useMemo(() => ({ resetKey, onToken, onError }), [resetKey, onToken, onError]);
  return { send, phase, widget };
}

export type MagicRequest = ReturnType<typeof useMagicRequest>;
