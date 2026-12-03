import { ArrowRight } from 'lucide-react';
import { type FormEvent, type Ref, useState } from 'react';
import { SIGN_IN_CARD_COPY } from '@/shared/copy/login-reasons.ts';
import { INVALID_EMAIL } from '@/shared/copy/sign-in.ts';
import { strictEmail } from '@/shared/email.ts';
import { isApiError } from '../lib/errors.ts';
import { caretX } from '../lib/gaze.ts';
import { Button, Callout, FormField, Input, useNow } from '../ui/index.ts';
import { isStandalone } from './device.ts';
import type { Choice } from './login-choose-face.tsx';
import { type SignInError, signInError } from './login-errors.ts';
import { failure, type SceneActions } from './login-scene.tsx';
import { CHALLENGE_FAILED } from './use-magic-request.ts';
import { followablePath, type SignIn } from './use-sign-in.ts';

/** A rate limit's wait when the server gives none (the copy says "a minute"). */
const RATE_WAIT_MS = 60_000;

const isEmail = (value: string) => strictEmail(value) !== null;

/** What the card shows after Continue (the email face itself is `ask`). */
export type SignInStep =
  | { kind: 'ask' }
  | { kind: 'redirect'; email: string; provider: string; path: string }
  | { kind: 'choose'; email: string; providers: Choice[]; emailLink: boolean };

export interface EmailFaceProps {
  /** `?use=email`: skip discovery and ask for the magic link directly. */
  direct: boolean;
  /** One line from ?reason=, shown until something goes wrong. */
  notice: string | null;
  signIn: SignIn;
  scene: SceneActions;
  emailRef: Ref<HTMLInputElement>;
  onSent: (email: string) => void;
  onStep: (step: SignInStep) => void;
}

/** Front face: one email field and Continue. */
export function EmailFace({
  direct,
  notice,
  signIn,
  scene,
  emailRef,
  onSent,
  onStep,
}: EmailFaceProps) {
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [error, setError] = useState<SignInError>();
  const [standalone] = useState(isStandalone);
  const [waitUntil, setWaitUntil] = useState(0);
  const now = useNow(1000, waitUntil > 0);
  const waitLeft = Math.max(0, Math.ceil((waitUntil - now) / 1000));

  function fail(err: unknown) {
    if (isApiError(err) && err.status === 422) {
      scene.fail('slip');
      return setFieldError(INVALID_EMAIL);
    }
    if (isApiError(err) && err.status === 429) setWaitUntil(Date.now() + RATE_WAIT_MS);
    setError(signInError(err));
    scene.fail(failure(err));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFieldError(undefined);
    setError(undefined);
    const value = email.trim();
    if (!isEmail(value)) {
      scene.fail('slip');
      return setFieldError(INVALID_EMAIL);
    }
    if (direct) {
      const sent = await signIn.send(value);
      if (sent.ok) return onSent(value);
      if ('challenge' in sent) {
        scene.fail('error');
        return setError({ message: CHALLENGE_FAILED });
      }
      return fail(sent.error);
    }
    const result = await signIn.discover(value);
    if (!result.ok) {
      if ('challenge' in result) {
        scene.fail('error');
        return setError({ message: CHALLENGE_FAILED });
      }
      return fail(result.error);
    }
    const r = result.response;
    if (r.method === 'email') return onSent(value);
    if (r.method === 'redirect') {
      const path = followablePath(r.url);
      if (!path) return fail(new Error('Sign-in could not continue.'));
      return onStep({ kind: 'redirect', email: value, provider: r.provider.label, path });
    }
    const providers = r.providers.flatMap((p) => {
      const path = followablePath(p.url);
      return path ? [{ id: p.id, label: p.label, path }] : [];
    });
    if (providers.length === 0)
      return r.email ? onSent(value) : fail(new Error('No sign-in method.'));
    onStep({ kind: 'choose', email: value, providers, emailLink: r.email });
  }

  const busy = signIn.phase !== 'idle';
  const label = direct
    ? standalone
      ? SIGN_IN_CARD_COPY.emailCode
      : SIGN_IN_CARD_COPY.emailLink
    : SIGN_IN_CARD_COPY.continue;
  return (
    <div className="flex flex-1 flex-col justify-center gap-6">
      {notice ? <Callout>{notice}</Callout> : null}
      {error ? (
        <Callout tone="danger" title={error.title}>
          {error.message}
        </Callout>
      ) : null}
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormField label="Email" error={fieldError}>
          {(control) => (
            <Input
              {...control}
              ref={emailRef}
              type="email"
              autoComplete="username webauthn"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              placeholder="name@example.com"
              value={email}
              onBlur={() => scene.gaze(null)}
              onChange={(e) => {
                setEmail(e.target.value);
                const v = e.target.value.trim();
                const valid = isEmail(v);
                // A shown error goes as soon as the address is valid.
                if (valid) setFieldError(undefined);
                scene.setLetter(valid ? v.charAt(0).toUpperCase() : null);
                scene.gaze(caretX(e.target, e.target.value.length));
              }}
            />
          )}
        </FormField>
        <Button
          type="submit"
          className="w-full"
          loading={busy}
          disabled={waitLeft > 0}
          iconEnd={busy || waitLeft > 0 ? null : <ArrowRight aria-hidden />}
        >
          {signIn.phase === 'checking'
            ? SIGN_IN_CARD_COPY.checking
            : waitLeft > 0
              ? `Try again in ${waitLeft}s`
              : label}
        </Button>
      </form>
    </div>
  );
}
