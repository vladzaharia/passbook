import type { ReactNode } from 'react';
import { Button, Callout, Card, CardBody, EmptyState } from '../../ui/index.ts';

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
  busy,
  onStart,
  onOther,
  actions,
}: {
  state: OAuthState;
  name: string;
  /** The provider's own error text, for failed. */
  detail?: string | undefined;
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
    <div role="alert" className="flex min-w-0 flex-col items-center gap-3">
      <EmptyState
        art="wallet"
        mood={copy.mood}
        title={copy.title}
        description={copy.line}
        action={copy.action}
      />
      {onOther ? (
        <Button variant="ghost" size="sm" onClick={onOther}>
          Choose another source
        </Button>
      ) : null}
    </div>
  );
}
