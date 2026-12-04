import { useCallback, useMemo } from 'react';
import {
  SameOriginAuthPath,
  type SignInRequest,
  type SignInResponse,
  SignInResponseSchema,
} from '@/shared/contracts/sign-in.ts';
import { api } from '../lib/api.ts';
import { isStandalone } from './device.ts';
import {
  postMagicRequest,
  type SendResult,
  useChallenge,
  useTokenRun,
} from './use-magic-request.ts';

export type DiscoverResult =
  | { ok: true; response: SignInResponse }
  | { ok: false; challenge: true }
  | { ok: false; error: unknown };

/** A path the page may navigate to: same-origin /auth/ only (the contract's rule, checked again here). */
export function followablePath(url: string): string | null {
  const parsed = SameOriginAuthPath.safeParse(url);
  return parsed.success ? parsed.data : null;
}

/**
 * POST /auth/sign-in (discovery) and POST /auth/magic/request behind one Turnstile widget.
 * The response's method picks the face; `send` is the unchanged magic-link request.
 */
export function useSignIn(next: string | null) {
  const challenge = useChallenge();
  const { phase, run } = useTokenRun(challenge);

  const discover = useCallback(
    async (email: string): Promise<DiscoverResult> => {
      const result = await run((turnstileToken) => {
        const body: SignInRequest = {
          email,
          turnstileToken,
          ...(next ? { next } : {}),
          ...(isStandalone() ? { prefer: 'code' as const } : {}),
        };
        return api.post('/auth/sign-in', SignInResponseSchema, body);
      });
      return result.ok ? { ok: true, response: result.value } : result;
    },
    [run, next],
  );
  const send = useCallback(
    async (email: string): Promise<SendResult> => {
      const result = await run((token) => postMagicRequest(email, token, next));
      return result.ok ? { ok: true } : result;
    },
    [run, next],
  );
  const { resetKey, onToken, onError } = challenge;
  const widget = useMemo(() => ({ resetKey, onToken, onError }), [resetKey, onToken, onError]);
  return { discover, send, phase, widget };
}

export type SignIn = ReturnType<typeof useSignIn>;
