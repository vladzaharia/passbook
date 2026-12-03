import { Lock } from 'lucide-react';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { SIGN_IN_CARD_COPY } from '@/shared/copy/login-reasons.ts';
import { AUTH_PAGE_COPY, SIGN_IN_FOOTER, SIGN_IN_SENT } from '@/shared/copy/sign-in.ts';
import { TURNSTILE_ACTION, TURNSTILE_SIGN_IN_ACTION } from '@/shared/turnstile.ts';
import { prefersReducedMotion } from '../lib/motion.ts';
import { Callout, Skeleton } from '../ui/index.ts';
import { ChooseFace } from './login-choose-face.tsx';
import { CodeFace } from './login-code-face.tsx';
import { EmailFace, type SignInStep } from './login-email-face.tsx';
import { type SignInError, signInError } from './login-errors.ts';
import { RedirectFace } from './login-redirect-face.tsx';
import type { SceneActions } from './login-scene.tsx';
import { Turnstile } from './turnstile.tsx';
import { useFaceHeight } from './use-face-height.ts';
import { CHALLENGE_FAILED } from './use-magic-request.ts';
import { useSignIn } from './use-sign-in.ts';
import './login-card.css';

/** An address that wraps after "@" and dots, never mid-label. */
const breakable = (email: string) => {
  let at = 0;
  return email.split(/(?<=[@.])/).flatMap((part) => {
    const key = at;
    at += part.length;
    return key ? [<wbr key={`b${key}`} />, part] : [part];
  });
};

/** One face of the hosted card: body, then the footer split off by a divider. */
function Face({
  side,
  hidden,
  faceRef,
  title,
  lede,
  minHeight,
  children,
}: {
  side: 'email' | 'code';
  hidden: boolean;
  faceRef: RefObject<HTMLElement | null>;
  title: string;
  lede?: ReactNode;
  minHeight?: number | undefined;
  children: ReactNode;
}) {
  const Heading = hidden ? 'p' : 'h1';
  return (
    <section
      ref={faceRef}
      className="wl-login-face wl-foil-edge flex flex-col overflow-hidden rounded-xl border border-border bg-surface-raised shadow-elevation-1"
      data-side={side}
      inert={hidden}
      aria-hidden={hidden || undefined}
      style={minHeight ? { minHeight } : undefined}
    >
      <div className="flex flex-1 flex-col gap-6 p-5 sm:p-6">
        <div>
          {/* The face turned away is inert: one h1 in the document. */}
          <Heading
            tabIndex={-1}
            className="text-2xl font-semibold tracking-[-0.015em] text-fg-strong outline-none"
          >
            {title}
          </Heading>
          {lede ? <p className="mt-1 break-words text-sm text-fg-muted">{lede}</p> : null}
        </div>
        {children}
      </div>
      <p className="flex items-start gap-2 border-t border-border px-5 py-4 text-sm text-fg-muted sm:px-6">
        <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
        {SIGN_IN_FOOTER}
      </p>
    </section>
  );
}

/** The front face while the session loads: the final controls' heights, so nothing shifts. */
export function EmailFaceSkeleton({ notice }: { notice: string | null }) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      {notice ? <Callout>{notice}</Callout> : null}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-12" />
          <Skeleton className="h-9 pointer-coarse:h-11" />
        </div>
        <Skeleton className="h-9 pointer-coarse:h-11" />
      </div>
    </div>
  );
}

export interface LoginCardProps {
  /** A safe path to return to, or null for the landing rule. */
  next: string | null;
  /** One line from ?reason= above the form. */
  notice: string | null;
  /** `?use=email`: ask for the magic link directly, no discovery. */
  direct?: boolean;
  /** Null while the session loads. */
  methods: { siteKey: string } | null;
  /** Replaces the front body (load error, nothing enabled). */
  front?: ReactNode;
  scene: SceneActions;
}

/**
 * The hosted sign-in card. The flipper is as tall as the active face (the far face is out of
 * flow) and its height eases with the turn. Sending the link posts the top card and flips this
 * one (640 ms spring) to the code face, the far face inert. Under reduced motion the faces
 * crossfade.
 */
export function LoginCard({ next, notice, direct = false, methods, front, scene }: LoginCardProps) {
  const signIn = useSignIn(next);
  const [step, setStep] = useState<SignInStep>({ kind: 'ask' });
  const [viaError, setViaError] = useState<SignInError>();
  const stepKind = useRef(step.kind);
  stepKind.current = step.kind;
  const [askHeight, setAskHeight] = useState(0);
  // The challenge slot stays collapsed unless Turnstile needs the visitor (managed fallback).
  const [challengeShown, setChallengeShown] = useState(false);
  const [sent, setSent] = useState<{ email: string; at: number } | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const face = sent ? 'code' : 'email';
  // Discovery posts /auth/sign-in; every other request from the card is the magic-link one.
  const action =
    direct || sent || step.kind !== 'ask' ? TURNSTILE_ACTION : TURNSTILE_SIGN_IN_ACTION;
  const lastFace = useRef(face);
  const sizing = useFaceHeight(face);

  // Redirect and chooser take the ask face's height, so the card does not jump between them.
  useLayoutEffect(() => {
    const el = sizing.email.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = () => {
      if (stepKind.current === 'ask' && el.offsetHeight > 0) setAskHeight(el.offsetHeight);
    };
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, [sizing.email]);

  // A back-forward restore shows the page as it was left: reopen the email face.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => e.persisted && setStep({ kind: 'ask' });
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);

  // Focus moves to the new face's heading.
  useEffect(() => {
    if (step.kind === 'ask') return;
    document.querySelector<HTMLElement>('.wl-login-face[data-side="email"] h1')?.focus();
  }, [step.kind]);

  // Focus follows the flip: the code field once the card faces front (the spring is face-on by
  // then; the 120 ms wait is in login-card.css), the email field on return.
  useEffect(() => {
    if (lastFace.current === face) return;
    lastFace.current = face;
    const target = face === 'code' ? codeRef.current : emailRef.current;
    if (!target || prefersReducedMotion()) {
      target?.focus();
      return;
    }
    const t = setTimeout(() => target.focus(), face === 'code' ? 500 : 360);
    return () => clearTimeout(t);
  }, [face]);

  /** "Use email instead" / "Email me a sign-in link": the unchanged magic-link request. */
  async function viaEmail(email: string) {
    const result = await signIn.send(email);
    if (!result.ok) {
      scene.fail('error');
      setViaError(
        'challenge' in result ? { message: CHALLENGE_FAILED } : signInError(result.error),
      );
      return;
    }
    scene.send();
    setViaError(undefined);
    setStep({ kind: 'ask' });
    setSent({ email, at: Date.now() });
  }

  return (
    <div className="wl-login-card">
      <div
        className="wl-login-flipper"
        data-face={face}
        data-turning={sizing.turning || undefined}
        style={sizing.height ? { height: sizing.height } : undefined}
      >
        <Face
          side="email"
          faceRef={sizing.email}
          hidden={face !== 'email'}
          title={step.kind === 'choose' ? SIGN_IN_CARD_COPY.chooseHeading : 'Sign in'}
          minHeight={step.kind === 'ask' ? undefined : askHeight}
        >
          {front ??
            (methods ? (
              <>
                <div
                  className="flex flex-1 flex-col"
                  hidden={step.kind !== 'ask'}
                  inert={step.kind !== 'ask'}
                >
                  <EmailFace
                    direct={direct}
                    notice={notice}
                    signIn={signIn}
                    scene={scene}
                    emailRef={emailRef}
                    onStep={setStep}
                    onSent={(email) => {
                      scene.send();
                      setSent({ email, at: Date.now() });
                    }}
                  />
                </div>
                {viaError && step.kind !== 'ask' ? (
                  <Callout tone="danger" title={viaError.title}>
                    {viaError.message}
                  </Callout>
                ) : null}
                {step.kind === 'redirect' ? (
                  <RedirectFace
                    provider={step.provider}
                    path={step.path}
                    busy={signIn.phase !== 'idle'}
                    onEmail={() => void viaEmail(step.email)}
                  />
                ) : null}
                {step.kind === 'choose' ? (
                  <ChooseFace
                    providers={step.providers}
                    email={step.emailLink}
                    busy={signIn.phase !== 'idle'}
                    onEmail={() => void viaEmail(step.email)}
                    onBack={() => setStep({ kind: 'ask' })}
                  />
                ) : null}
              </>
            ) : (
              <EmailFaceSkeleton notice={notice} />
            ))}
        </Face>
        <Face
          side="code"
          faceRef={sizing.code}
          hidden={face !== 'code'}
          title={AUTH_PAGE_COPY.checkEmail}
          lede={
            <>
              <span className="font-medium text-fg-strong">{breakable(sent?.email ?? '')}</span>
              <br />
              {SIGN_IN_SENT}
            </>
          }
        >
          <CodeFace
            key={sent?.at ?? 0}
            email={sent?.email ?? ''}
            sentAt={sent?.at ?? 0}
            request={signIn}
            scene={scene}
            codeRef={codeRef}
            onBack={() => {
              scene.back();
              setSent(null);
            }}
          />
        </Face>
      </div>
      {methods ? (
        <div
          className={challengeShown ? 'flex justify-center pt-4' : 'h-0 overflow-hidden'}
          data-shown={challengeShown || undefined}
        >
          <Turnstile
            siteKey={methods.siteKey}
            action={action}
            {...signIn.widget}
            onInteractive={setChallengeShown}
          />
        </div>
      ) : null}
    </div>
  );
}
