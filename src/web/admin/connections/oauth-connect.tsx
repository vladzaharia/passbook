import { useMutation } from '@tanstack/react-query';
import { OAuthStartSchema } from '@/shared/contracts/connections-oauth.ts';
import { api } from '../../lib/api.ts';
import { Button, Callout, toast } from '../../ui/index.ts';
import { useConnector } from './api.ts';
import { leaveFor } from './oauth-leave.ts';
import { OAuthStates, oauthStateOf } from './oauth-states.tsx';
import type { ConnectionDetailSearch } from './search.ts';

export async function startOAuth(id: string): Promise<void> {
  const { url } = await api.post(`/api/v1/connections/${id}/oauth/start`, OAuthStartSchema);
  leaveFor(url);
}

/** On a connection's page: the sign-in's result, and Connect while no token is held. */
export function OAuthStatus({
  connection: { id, orgId, connectorType: type, hasCredential },
  canManage,
  result,
}: {
  connection: { id: string; orgId: string; connectorType: string; hasCredential: boolean };
  canManage: boolean;
  result: ConnectionDetailSearch['oauth'];
}) {
  const connector = useConnector(type, orgId);
  const start = useMutation({
    mutationFn: () => startOAuth(id),
    onError: (error) => toast.error(error, 'Could not start the sign-in'),
  });
  if (connector.data?.capabilities.auth !== 'oauth2') return null;
  const state = oauthStateOf(result);
  if (state === 'failed' || state === 'refused' || state === 'expired') {
    return canManage ? (
      <div className="mb-6 w-full">
        <OAuthStates
          state={state}
          name={connector.data.displayName}
          busy={start.isPending}
          onStart={() => start.mutate()}
        />
      </div>
    ) : (
      <Callout className="mb-6" tone="danger" title="Sign-in did not finish">
        {connector.data.displayName} refused or the link expired. Sign in again.
      </Callout>
    );
  }
  if (!hasCredential) {
    return (
      <Callout
        className="mb-6"
        tone="warning"
        title="Not connected"
        actions={
          canManage ? (
            <Button size="sm" busy="pulse" loading={start.isPending} onClick={() => start.mutate()}>
              Connect
            </Button>
          ) : undefined
        }
      >
        {`Sign in to ${connector.data.displayName} to start syncing.`}
      </Callout>
    );
  }
  return result === 'connected' ? (
    <Callout className="mb-6" tone="success" title="Connected" />
  ) : null;
}
