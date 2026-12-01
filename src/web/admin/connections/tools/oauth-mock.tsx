import { errorMessage } from '../../../lib/errors.ts';
import { Button } from '../../../ui/button.tsx';
import { useConnectionToolsApi, useToolWrite } from './api.ts';

/** Starts the connection's OAuth flow against the mock provider and shows where it goes. */
export function OAuthMock({ id }: { id: string }) {
  const api = useConnectionToolsApi();
  const start = useToolWrite('oauth', () => api.oauthStart(id));
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button disabled={start.isPending} onClick={() => start.mutate(undefined)}>
          Run flow
        </Button>
      </div>
      {start.isError ? <p role="alert">{errorMessage(start.error)}</p> : null}
      {start.data ? (
        <p role="status" className="break-all font-mono">
          {start.data.url}
        </p>
      ) : null}
    </div>
  );
}
