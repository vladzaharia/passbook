import { Button, EmptyState } from '../../ui/index.ts';
import { type OAuthState, OAuthStates } from './oauth-states.tsx';

/**
 * What replaces Review's summary once Create runs: creating, done, or for a vendor that signs in,
 * the sign-in's own states. A failed create keeps the summary and shows its error there.
 */
export function ReviewDone({
  name,
  pending,
  oauth,
  oauthDetail,
  onOpen,
  onAnother,
  onRetry,
}: {
  name: string;
  /** The create call is running. */
  pending: boolean;
  oauth: OAuthState | undefined;
  oauthDetail?: string | undefined;
  onOpen: () => void;
  onAnother: () => void;
  onRetry: () => void;
}) {
  if (pending) {
    return (
      <div role="status" aria-live="polite">
        <EmptyState art="wallet" mood="curious" title="Creating connection" />
      </div>
    );
  }
  if (oauth) {
    return (
      <div className="flex min-w-0 flex-col items-center gap-3">
        <OAuthStates state={oauth} name={name} detail={oauthDetail} onStart={onRetry} />
        {oauth === 'connecting' ? null : (
          <Button variant="ghost" size="sm" onClick={onOpen}>
            Open connection
          </Button>
        )}
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite" className="flex min-w-0 flex-col items-center gap-3">
      <EmptyState
        art="wallet"
        mood="happy"
        title={`${name} is connected`}
        action={<Button onClick={onOpen}>Open connection</Button>}
      />
      <Button variant="ghost" size="sm" onClick={onAnother}>
        Add another
      </Button>
    </div>
  );
}
