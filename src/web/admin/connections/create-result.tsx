import { Link2 } from 'lucide-react';
import type { ResultSpec } from '../../ui/wizard/wizard-result.tsx';
import { type CreateReview, passLine, syncLine } from './create-review.tsx';
import { type OAuthState, OAuthStates } from './oauth-states.tsx';

interface AfterCreate {
  oauth: { state: OAuthState; detail?: string } | undefined;
  retry: () => void;
  open: () => void;
}

/**
 * What Create hands back: for a vendor that signs in, the sign-in's own states; otherwise the
 * connection and what it does next. A webhook source leaves for its setup page, so it has none.
 */
export function createResult({
  name,
  review,
  oauth2,
  secretHeld,
  after,
  onAnother,
}: {
  name: string;
  review: CreateReview;
  oauth2: boolean;
  /** A webhook secret was made: sign-in waits on the connection's page, which shows it first. */
  secretHeld: boolean;
  after: AfterCreate;
  onAnother: () => void;
}): ResultSpec {
  if (oauth2 && !secretHeld) {
    const state = after.oauth?.state ?? 'connecting';
    return {
      title: `Sign in to ${name}`,
      kind: 'notice',
      body: (
        <OAuthStates state={state} name={name} detail={after.oauth?.detail} onStart={after.retry} />
      ),
      ...(state === 'connecting' ? {} : { doneLabel: 'Open connection', onDone: after.open }),
    };
  }
  const sync = syncLine(review);
  return {
    title: `${name} connected`,
    icon: <Link2 aria-hidden />,
    next: [
      ...(sync ? [{ title: review.upload ? 'First file' : 'Sync', line: sync }] : []),
      { title: 'Passes', line: passLine(review) },
    ],
    secondary: { label: 'Add another', onSelect: onAnother },
    doneLabel: 'Open connection',
    onDone: after.open,
  };
}
