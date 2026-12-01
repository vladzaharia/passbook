import type { ReactNode } from 'react';
import { Badge, Button, Callout, Card, CardBody, EmptyState } from '../../ui/index.ts';

/** The sign-in's states, in the wizard and on the connection's page. */
export type OAuthState = 'ready' | 'connecting' | 'granted' | 'refused' | 'expired' | 'failed';

/** `?oauth=` on the connection's page: the callback sends connected or failed. */
export const oauthStateOf = (result: string | undefined): OAuthState | undefined =>
  result === 'connected'
    ? 'granted'
    : result === 'failed' || result === 'refused' || result === 'expired'
      ? (result as OAuthState)
      : undefined;

/**
 * One panel per state of the vendor's sign-in. Connecting loops the curious buddy under an
 * indeterminate bar; granted, refused and expired swap in place with no layout jump.
 */
export function OAuthStates({
  state,
  name,
  detail,
  scopes,
  busy,
  onStart,
  onOther,
  actions,
}: {
  state: OAuthState;
  name: string;
  /** The provider's own error text, for failed. */
  detail?: string | undefined;
  /** The scopes the sign-in asks for, for ready. */
  scopes?: readonly string[] | undefined;
  busy?: boolean;
  /** Connect, Try again or Start again. */
  onStart?: () => void;
  /** Choose another source. */
  onOther?: () => void;
  /** What follows a granted sign-in. */
  actions?: ReactNode;
}) {
  const again = (label: string) =>
    onStart ? (
      <Button variant="outline" busy="pulse" loading={busy} onClick={onStart}>
        {label}
      </Button>
    ) : undefined;
  if (state === 'ready') {
    return (
      <Callout tone="info" title={`Sign in to ${name} next`}>
        After Create you sign in at {name} and approve access. You return here. PassBook keeps no{' '}
        {name} password.
        {scopes?.length ? (
          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="text-fg-muted">Scopes</span>
            {scopes.map((scope) => (
              <Badge key={scope}>{scope}</Badge>
            ))}
          </div>
        ) : null}
      </Callout>
    );
  }
  if (state === 'granted') {
    return (
      <Card>
        <CardBody>
          <Callout tone="success" title={`${name} connected`} actions={actions}>
            The token refreshes automatically.
          </Callout>
        </CardBody>
      </Card>
    );
  }
  if (state === 'connecting') {
    return (
      <div role="status" aria-live="polite" className="flex min-w-0 flex-col gap-3">
        <EmptyState
          art="wallet"
          mood="curious"
          title={`Waiting for ${name}`}
          description={`Approve access in the ${name} window.`}
        />
        <div
          role="progressbar"
          aria-label={`Waiting for ${name}`}
          className="relative h-0.5 w-full overflow-hidden rounded-full bg-surface-sunken"
        >
          <span aria-hidden className="wl-rail wl-essential" />
        </div>
      </div>
    );
  }
  const copy = {
    refused: {
      mood: 'sad' as const,
      title: `${name} access refused`,
      line: 'You declined the request. Nothing was connected.',
      action: again('Try again'),
    },
    expired: {
      mood: 'flat' as const,
      title: 'The approval link expired',
      line: 'Approvals last 10 minutes. Start again to get a new one.',
      action: again('Start again'),
    },
    failed: {
      mood: 'sad' as const,
      title: `${name} returned an error`,
      line: detail ?? `The sign-in did not finish. Try again.`,
      action: again('Try again'),
    },
  }[state];
  return (
    <div role="alert" className="flex w-full min-w-0 flex-col items-center gap-3">
      <EmptyState
        art="wallet"
        mood={copy.mood}
        title={copy.title}
        description={copy.line}
        action={copy.action}
        className="w-full"
      />
      {onOther ? (
        <Button variant="ghost" size="sm" onClick={onOther}>
          Choose another source
        </Button>
      ) : null}
    </div>
  );
}
