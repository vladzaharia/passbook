import { type ErrorComponentProps, Link, useRouter, useRouterState } from '@tanstack/react-router';
import { LayoutDashboard, LogIn } from 'lucide-react';
import type { ErrorAudience } from '@/shared/copy/error-card.ts';
import { AUTH_PAGE_COPY } from '@/shared/copy/sign-in.ts';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { useOrgTimeZone } from '../../admin/settings/use-org-time-zone.ts';
import { hasReloadedForChunk } from '../../lib/chunk-reload.ts';
import { isApiError } from '../../lib/errors.ts';
import { isAdminPath } from '../../lib/guards.ts';
import { usePalette } from '../../lib/palette.ts';
import { parseAdminPath } from '../../lib/scope.ts';
import { signOut, useSession } from '../../lib/session.ts';
import { Button } from '../button.tsx';
import { ErrorCard, type ErrorCardProps } from '../error-card/error-card.tsx';
import { isChunkLoadError } from '../error-state.tsx';
import { StateView } from '../state-view.tsx';
import { AppShell } from './app-shell.tsx';
import { PORTAL_BAR } from './portal-layout.tsx';

// Failures render the error card (ui/error-card); the pages below keep their own words for access.

/** No access to this page: the card's `not-allowed` row, with the way back and switch account. */
export function ForbiddenPage() {
  return <AppErrorCard slug="not-allowed" status={403} />;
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
 * elsewhere it is the page, with the stage mount behind it. `page` makes it the whole page (stage, main landmark) in the console too, where the shell is gone.
 */
function AppErrorCard({ page, ...props }: ErrorCardProps & { page?: boolean | undefined }) {
  const { pathname, href } = useRouterState({
    select: (s) => ({ pathname: s.location.pathname, href: s.location.href }),
  });
  const palette = usePalette();
  const { authed } = useSession();
  const audience = audienceOf(pathname);
  const inConsole = audience === 'console';
  // The org's zone where the path names an org; the card falls back to America/Los_Angeles.
  const scope = inConsole ? parseAdminPath(pathname).scope : undefined;
  const orgZone = useOrgTimeZone(scope?.kind === 'org' ? scope.orgId : undefined);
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
      size={inConsole && !page ? 'embedded' : 'auto'}
      stage={!inConsole || page === true}
      landmark={page === true}
      path={pathname}
      {...(scope?.kind === 'org' ? { timeZone: orgZone } : {})}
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

/** A lazy chunk still fails after the one reload: a deploy replaced the build this page runs. One action, reload. */
export function StaleAppPage({ page }: { page?: boolean | undefined }) {
  return <AppErrorCard slug="stale-app" page={page} onRetry={() => window.location.reload()} />;
}

/**
 * Route error component: 403 gets the forbidden page; Polaris ID sign-in its own; everything else
 * is the card for the error's status. Without a network (a page's chunk or its data) it is the
 * offline card, which retries once when the connection returns; a chunk that fails while online
 * is the stale-app card once chunk-reload has reloaded (before that, the page is about to reload and
 * the card is the generic one). The shell stays.
 */
export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const chunk = isChunkLoadError(error);
  if (isApiError(error) && error.code === 'IDP_SIGN_IN_REQUIRED') return <PolarisIdPage />;
  if (isApiError(error) && error.isForbidden) return <ForbiddenPage />;
  const retry = () => {
    reset();
    void router.invalidate();
  };
  const down = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (chunk) {
    const reload = () => window.location.reload();
    if (down) return <AppErrorCard slug="offline" onRetry={reload} />;
    if (hasReloadedForChunk()) return <StaleAppPage />;
    return <AppErrorCard slug="unknown" code="client_error" onRetry={reload} retryMode={null} />;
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
  if (down) return <AppErrorCard slug="offline" onRetry={retry} />;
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
