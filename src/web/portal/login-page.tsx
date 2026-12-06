import { RefreshCw } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { LOGIN_REASONS, type LoginReason, SIGN_IN_CARD_COPY } from '@/shared/copy/login-reasons.ts';
import { SURFACE_WORD_OF_SPACE } from '@/shared/copy/surfaces.ts';
import { homeFor, safeNextPath } from '@/shared/next.ts';
import { needsPocketId, operatorSpaceOf } from '@/shared/spaces.ts';
import { errorMessage } from '../lib/errors.ts';
import { clearSignedOut, signedOutJustNow, signedOutNext, useSession } from '../lib/session.ts';
import { UnpluggedArt } from '../ui/art/unplugged.tsx';
import { Button, Callout } from '../ui/index.ts';
import { Wordmark } from '../ui/layout/wordmark.tsx';
import { LegalLinks } from '../ui/legal-links.tsx';
import { goTo } from './goto.ts';
import { LoginCard } from './login-card.tsx';
import { LoginScene, useLoginScene } from './login-scene.tsx';

/** The signed-in operator gate's link: the server picks the session's own provider. */
const continueHref = (next: string | null) =>
  next ? `/auth/sign-in/continue?next=${encodeURIComponent(next)}` : '/auth/sign-in/continue';

// Read once per page load (a remount while the session loads still waves); cleared after mount.
let bye: boolean | undefined;
let byeNext: string | null | undefined;

/**
 * The hosted sign-in page: one header band (the wordmark left, the wallet seated on the card's top
 * edge at the right), then the card. The worker's SSR auth pages (src/worker/ssr/hosted.ts)
 * mirror these metrics exactly.
 */
export function LoginPage({
  next: rawNext,
  reason,
  use,
}: {
  next?: string | undefined;
  reason?: LoginReason | undefined;
  /** `email`: skip discovery and request the magic link directly. */
  use?: 'email' | undefined;
}) {
  const { session, isPending, isError, error: loadError, refetch } = useSession();
  bye ??= signedOutJustNow();
  byeNext ??= signedOutNext();
  // A switch through Polaris ID's end-session comes back without ?next=; this tab kept it.
  const next = safeNextPath(rawNext) ?? byeNext;
  const [scene, sceneActions] = useLoginScene();
  useEffect(clearSignedOut, []);

  const operator = operatorSpaceOf(next);
  // An email session sent to Admin or Developers stays here: only Polaris ID opens them.
  const emailAtOperator =
    session?.authenticated === true &&
    operator !== null &&
    needsPocketId(operator, session.amr, session.consoleUntil);
  const roles = session?.authenticated && !emailAtOperator ? session.roles : null;
  useEffect(() => {
    if (roles) goTo(homeFor(roles, next));
  }, [roles, next]);
  useEffect(() => {
    document.title = 'Sign in · PassBook';
  }, []);

  const loginNotice = reason
    ? LOGIN_REASONS[reason]
    : emailAtOperator
      ? LOGIN_REASONS.polaris
      : null;
  let front: ReactNode;
  let failed = false;
  let methods: { siteKey: string } | null = null;
  if (isPending || roles) {
    front = undefined;
  } else if (isError || !session) {
    failed = true;
    // The card keeps the code face's height: the callout sits mid-card with the pulled plug.
    front = (
      <div className="flex flex-1 flex-col items-center justify-center gap-4">
        <UnpluggedArt size="sm" />
        <Callout
          tone="danger"
          actions={
            <Button
              variant="outline"
              iconStart={<RefreshCw aria-hidden />}
              onClick={() => void refetch()}
            >
              Retry
            </Button>
          }
        >
          {errorMessage(loadError)}
        </Callout>
      </div>
    );
  } else if (emailAtOperator) {
    // Signed in by email link: no address to ask for, one way on.
    front = (
      <div className="flex flex-1 flex-col justify-center gap-6">
        {loginNotice ? <Callout>{loginNotice}</Callout> : null}
        <Button asChild className="w-full">
          <a href={continueHref(next)}>
            {SIGN_IN_CARD_COPY.continueWith(SIGN_IN_CARD_COPY.polaris)}
          </a>
        </Button>
      </div>
    );
  } else if (!session.authenticated) {
    if (!session.oidcEnabled && !session.magicLinkEnabled) {
      failed = true;
      front = <p className="text-sm text-fg-muted">Sign-in is unavailable.</p>;
    } else {
      methods = { siteKey: session.turnstileSiteKey };
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col pt-8 pb-10 sm:pt-14">
      <div className="wl-login-band">
        <div className="wl-login-brand">
          <Wordmark
            hello={false}
            size="lg"
            tight={operator !== null}
            surface={operator ? SURFACE_WORD_OF_SPACE[operator] : undefined}
          />
        </div>
        <LoginScene state={scene} sad={failed} bye={bye} />
      </div>
      <div className="relative z-10 w-full">
        <LoginCard
          next={next}
          notice={loginNotice}
          direct={use === 'email'}
          methods={methods}
          front={front}
          scene={sceneActions}
        />
      </div>
      <LegalLinks className="mt-4" />
    </div>
  );
}
