import { useMutation } from '@tanstack/react-query';
import { OAuthStartSchema } from '@/shared/contracts/connections-oauth.ts';
import { api } from '../../lib/api.ts';
import { Button, Callout, toast } from '../../ui/index.ts';
import { useConnector } from './api.ts';
import { leaveFor } from './oauth-leave.ts';
import type { ConnectionDetailSearch } from './search.ts';

export async function startOAuth(id: string): Promise<void> {
  const { url } = await api.post(`/api/v1/connections/${id}/oauth/start`, OAuthStartSchema);
  leaveFor(url);
}

/** The wizard's Setup step for a connector that signs in with OAuth: the sign-in follows Create. */
export function OAuthNote({ name }: { name: string }) {
  return (
    <Callout tone="info" title={`Sign in to ${name} next`}>
      After Create you sign in at {name} and allow PassBook to read your records. No secret to
      paste.
    </Callout>
  );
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
  if (result === 'failed' || !hasCredential) {
    return (
      <Callout
        className="mb-6"
        tone={result === 'failed' ? 'danger' : 'warning'}
        title={result === 'failed' ? 'Sign-in did not finish' : 'Not connected'}
        actions={
          canManage ? (
            <Button size="sm" busy="pulse" loading={start.isPending} onClick={() => start.mutate()}>
              {result === 'failed' ? 'Try again' : 'Connect'}
            </Button>
          ) : undefined
        }
      >
        {result === 'failed'
          ? `${connector.data.displayName} refused or the link expired. Sign in again.`
          : `Sign in to ${connector.data.displayName} to start syncing.`}
      </Callout>
    );
  }
  return result === 'connected' ? (
    <Callout className="mb-6" tone="success" title="Connected" />
  ) : null;
}
