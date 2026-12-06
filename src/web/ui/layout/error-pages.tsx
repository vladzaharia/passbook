import { type ErrorComponentProps, Link, useRouter, useRouterState } from '@tanstack/react-router';
import { LayoutDashboard, LogIn, WalletCards } from 'lucide-react';
import { useEffect } from 'react';
import type { ErrorAudience } from '@/shared/copy/error-card.ts';
import { AUTH_PAGE_COPY } from '@/shared/copy/sign-in.ts';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { isApiError } from '../../lib/errors.ts';
import { isAdminPath } from '../../lib/guards.ts';
import { usePalette } from '../../lib/palette.ts';
import { signOut, useSession } from '../../lib/session.ts';
import { Button } from '../button.tsx';
import { ErrorCard, type ErrorCardProps } from '../error-card/error-card.tsx';
import { isChunkLoadError } from '../error-state.tsx';
import { StateView } from '../state-view.tsx';
import { AppShell } from './app-shell.tsx';
import { PORTAL_BAR } from './portal-layout.tsx';

// Failures render the error card (ui/error-card); the pages below keep their own words for access.

const ToMyPasses = () => (
  <Button variant="outline" asChild>
    <Link to="/">
      <WalletCards aria-hidden />
      {STATE_COPY.goToMyPasses}
    </Link>
  </Button>
);

export function ForbiddenPage() {
  const { authed } = useSession();
  // Switching accounts comes back here.
  const here = useRouterState({ select: (s) => s.location.href });
  // A holder who followed an admin link gets a way back to their passes.
  const holder = authed?.roles.includes('user') === true;
  return (
    <StateView
      size="stage"
      state="no-access"
      art="lock"
      heading
      title={STATE_COPY.forbidden}
      action={
        <div className="flex flex-wrap items-center justify-center gap-2">
          {holder ? <ToMyPasses /> : null}
          <Button
            variant="outline"
            iconStart={<LogIn aria-hidden />}
            onClick={() => void signOut(authed?.csrfToken, { next: here })}
          >
            {STATE_COPY.switchAccount}
          </Button>
        </div>
      }
    />
  );
}

/** An email-link session on a console page: only Polaris ID opens it. */
export function PolarisIdPage() {
  const here = useRouterState({ select: (s) => s.location.href });
  return (
    <StateView
      size="stage"
      state="no-access"
      art="lock"
      heading
      title={AUTH_PAGE_COPY.signInPolarisId}
      action={
        <Button asChild>
          <a href={`/auth/oidc/start?next=${encodeURIComponent(here)}`}>
            <LogIn aria-hidden />
            {AUTH_PAGE_COPY.signInPolarisId}
          </a>
        </Button>
      }
    />
  );
}

/**
 * Signed in and in the organization, but the role does not cover this section: say which role
 * and organization, and offer the nearest section the membership does open.
 */
export function ScopedDeniedPage({
  orgName,
  section,
  entry,
}: {
  orgName: string;
  section: string | undefined;
  entry: { to: string; label: string | undefined } | undefined;
}) {
  return (
    <ScopeRefusal
      description={`${orgName}: your role does not include ${section ?? 'this section'}.`}
      entry={entry && { to: entry.to, label: entry.label ? `Go to ${entry.label}` : undefined }}
    />
  );
}

/**
 * A scope the principal cannot open (platform pages without platform rights, an organization
 * without a membership): say why and offer one they can.
 */
export function ScopeRefusal({
  description,
  entry,
}: {
  description: string;
  entry: { to: string; label: string | undefined } | undefined;
}) {
  return (
    <StateView
      size="stage"
      state="no-access"
      art="lock"
      heading
      title={STATE_COPY.forbidden}
      line={description}
      action={
        <Button variant="outline" asChild>
          <Link to={entry?.to ?? '/admin/account'}>
            <LayoutDashboard aria-hidden />
            {entry?.label ?? 'Go to Account'}
          </Link>
        </Button>
      }
    />
  );
}

/** The card's audience from where the failure happened. */
function audienceOf(pathname: string): ErrorAudience {
  if (isAdminPath(pathname)) return 'console';
  return pathname.startsWith('/workbench') || pathname.startsWith('/developers')
    ? 'developer'
    : 'holder';
}

/**
 * The error card with this app's actions wired: search opens the palette, switching accounts signs
 * out, Polaris ID or the holder sign-in opens from here. In the console the card sits in the page;
 * elsewhere it is the page, with the stage mount behind it.
 */
function AppErrorCard(props: ErrorCardProps) {
  const { pathname, href } = useRouterState({
    select: (s) => ({ pathname: s.location.pathname, href: s.location.href }),
  });
  const palette = usePalette();
  const { authed } = useSession();
  const audience = audienceOf(pathname);
  const inConsole = audience === 'console';
  const hrefs = {
    home: inConsole ? '/admin' : '/',
    'sign-in': inConsole ? `/auth/oidc/start?next=${encodeURIComponent(href)}` : '/login',
    ...props.hrefs,
  };
  const onAction = (id: string) => {
    if (id === 'search' && palette) palette.open();
    else if (id === 'switch-account') void signOut(authed?.csrfToken, { next: href });
    else return props.onAction?.(id);
    return true;
  };
  return (
    <ErrorCard
      audience={audience}
      size={inConsole ? 'embedded' : 'auto'}
      stage={!inConsole}
      landmark={false}
      path={pathname}
      {...props}
      hrefs={hrefs}
      onAction={onAction}
    />
  );
}

/** A route that is not there. */
export function NotFoundPage() {
  return <AppErrorCard slug="not-found" status={404} />;
}

/**
 * Route error component: 403 gets the forbidden page; Polaris ID sign-in its own; everything else
 * is the card for the error's status. A chunk that failed to load (offline, deploy) asks for a
 * reload and keeps the shell.
 */
export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const chunk = isChunkLoadError(error);
  // Back online, a page that failed for want of a network loads again with no click. Server
  // answers (API errors) are not network failures and wait for Retry.
  const offlineFailure = chunk || !isApiError(error);
  useEffect(() => {
    if (!offlineFailure) return;
    const retry = () => {
      if (chunk) window.location.reload();
      else {
        reset();
        void router.invalidate();
      }
    };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [offlineFailure, chunk, reset, router]);
  if (isApiError(error) && error.code === 'IDP_SIGN_IN_REQUIRED') return <PolarisIdPage />;
  if (isApiError(error) && error.isForbidden) return <ForbiddenPage />;
  const retry = () => {
    reset();
    void router.invalidate();
  };
  if (chunk) {
    return <AppErrorCard slug="stale-app" onRetry={() => window.location.reload()} />;
  }
  if (isApiError(error)) {
    const wait = error.retryAfter;
    return (
      <AppErrorCard
        status={error.status}
        code={error.code}
        requestId={error.requestId}
        onRetry={retry}
        retrySeconds={wait}
        {...(error.status === 429 && wait ? { retryMode: 'wait' as const } : {})}
      />
    );
  }
  return <AppErrorCard slug="unknown" code="client_error" onRetry={retry} retryMode={null} />;
}

/**
 * For errors thrown above any layout (guards, such as a holder on /admin): the holder shell, so a
 * signed-in visitor keeps My passes, Account and the account menu.
 */
export function StandaloneError(props: ErrorComponentProps) {
  return (
    <AppShell bar={PORTAL_BAR} width="holder" holder>
      <RouteError {...props} />
    </AppShell>
  );
}
